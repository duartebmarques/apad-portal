// D135: what a person changed in Penpot. An exported .penpot file (a ZIP with one JSON file for each shape) against the map
// that server/penpotmake.ts wrote beside the file APAD sent: one plain line for each change, naming the mockup's element.
import { inflateRawSync } from "node:zlib";

/** The files of a ZIP, by its central directory. */
export function unzip(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>(); let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0 || b.readUInt32LE(e + 16) === 0xffffffff) throw new Error("the export is not a file APAD can read");
  let at = b.readUInt32LE(e + 16), total = 0;
  for (let n = b.readUInt16LE(e + 10); n > 0; n--) {
    const method = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), len = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42), name = b.toString("utf8", at + 46, at + 46 + len);
    if (/\.json$/.test(name)) { const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(start, start + size), d = method ? inflateRawSync(raw, { maxOutputLength: 64 << 20 }) : raw; if ((total += d.length) > 512 << 20) throw new Error("the export is too large"); out.set(name, d); }
    at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
/** Every shape of the file by id, Penpot's invisible root left out. */
export function shapes(file: Buffer): Map<string, any> {
  const out = new Map<string, any>();
  for (const [name, d] of unzip(file)) if (/^files\/[^/]+\/pages\/[^/]+\/[^/]+\.json$/.test(name)) { const s = JSON.parse(d.toString("utf8")); if (!/^0{8}-/.test(s.id)) out.set(s.id, s); }
  return out;
}

const uniq = (a: any[]) => [...new Set(a)], q = (s: unknown) => { const t = JSON.stringify(String(s)); return t.length > 300 ? `${t.slice(0, 299)}…"` : t; }; // one line, whatever is in it
const paragraphs = (s: any) => (s.content?.children ?? []).flatMap((set: any) => set.children ?? []);
const textOf = (s: any) => paragraphs(s).map((p: any) => p.children.map((r: any) => r.text).join("")).join("\n");
const runs = (s: any) => paragraphs(s).flatMap((p: any) => p.children.filter((r: any) => r.text).map((r: any) => ({ ...p, ...r })));
const hex = (f: any[] = []) => uniq(f.map((x) => String(x.fillColor ?? "picture or gradient").toLowerCase()));

export function changes(edited: Map<string, any>, was: Record<string, any>): string[] {
  const ids = Object.keys(was), out: string[] = []; if (!ids.some((id) => edited.has(id))) return ["everything: nothing of the mockup is in this file any more"];
  const px = (n: number) => String(Math.round(n * 10) / 10), differs = (a: number, b: number) => Math.abs(a - b) > 0.5, boxOf = (s: any) => s.selrect ?? s;
  const below = new Map<string | null, string[]>(); for (const id of ids) below.set(was[id].parent, [...(below.get(was[id].parent) ?? []), id]); const kids = (id: string) => below.get(id) ?? [];
  // A group has no place of its own in Penpot: it moved when everything left in it moved by the same way.
  const shift = (id: string): { dx: number; dy: number } | null => {
    const s = edited.get(id); if (!s) return null; if (was[id].kind !== "group") return { dx: boxOf(s).x - was[id].x, dy: boxOf(s).y - was[id].y };
    const all = kids(id).map(shift).filter((d) => d !== null); return all.length && all.every((d) => !differs(d.dx, all[0].dx) && !differs(d.dy, all[0].dy)) ? all[0] : { dx: 0, dy: 0 };
  };
  const say = (what: string, id: string, detail = "") => out.push(`${what}: [${q(was[id].board).slice(1, -1)}] ${q(was[id].name)}${detail ? ` | ${detail}` : ""} | element: ${was[id].element}`);
  const list = (a: string[], b: string[]) => a.join() !== b.join();
  const walk = (id: string, px0: number, py0: number) => { // px0, py0: how far the element around it moved
    const o = was[id], s = edited.get(id); if (!s) return say("removed", id, o.text ? `text was ${q(o.text)}` : kids(id).length ? "with everything in it" : "");
    const d = shift(id)!, dx = d.dx - px0, dy = d.dy - py0, b = boxOf(s);
    if (differs(dx, 0) || differs(dy, 0)) say("moved", id, [differs(dx, 0) && `${px(Math.abs(dx))} px ${dx > 0 ? "right" : "left"}`, differs(dy, 0) && `${px(Math.abs(dy))} px ${dy > 0 ? "down" : "up"}`].filter(Boolean).join(", "));
    if (o.kind !== "group" && (differs(b.width, o.width) || differs(b.height, o.height))) say("resized", id, `${px(o.width)} x ${px(o.height)} -> ${px(b.width)} x ${px(b.height)}`);
    if (s.hidden) say("hidden", id);
    if (o.kind === "text") {
      const now = textOf(s), r = runs(s), sizes = uniq(r.map((x: any) => String(x.fontSize))), weights = uniq(r.map((x: any) => String(x.fontWeight))), c = uniq(r.flatMap((x: any) => hex(x.fills)));
      if (now !== o.text) say("text changed", id, `${q(o.text)} -> ${q(now)}`); if (r.length && list(c, o.colors)) say("colour changed", id, `${o.colors} -> ${c}`);
      if (r.length && list(sizes, o.sizes)) say("font size changed", id, `${o.sizes} -> ${sizes}`); if (r.length && list(weights, o.weights)) say("font weight changed", id, `${o.weights} -> ${weights}`);
    } else if (o.kind !== "group") {
      const c = hex(s.fills), line = s.strokes?.[0]?.strokeColor?.toLowerCase() ?? null, rad = [s.r1 ?? 0, s.r2 ?? 0, s.r3 ?? 0, s.r4 ?? 0];
      if (list(c, o.colors)) say("colour changed", id, `${o.colors.join() || "none"} -> ${c.join() || "none"}`); if (line !== o.border) say("border colour changed", id, `${o.border ?? "none"} -> ${line ?? "none"}`);
      if (rad.some((v, i) => differs(v, o.radius[i]))) say("corners changed", id, `${o.radius.map(px)} -> ${rad.map(px)}`);
    }
    kids(id).forEach((k) => walk(k, d.dx, d.dy));
  };
  kids(null as any).forEach((id) => walk(id, 0, 0));
  for (const [id, s] of edited) {
    if (was[id] || (edited.has(s.parentId) && !was[s.parentId])) continue; // inside something new: named with it
    const home = was[s.parentId], frame = edited.get(s.frameId), b = boxOf(s), c = s.type === "text" ? uniq(runs(s).flatMap((x: any) => hex(x.fills))) : hex(s.fills);
    out.push(`added: ${home ? `[${q(home.board).slice(1, -1)}] ` : ""}${s.type} ${q(s.name)}${s.type === "text" ? ` saying ${q(textOf(s))}` : ""} | ${px(b.width)} x ${px(b.height)} at x ${px(b.x - (frame ? boxOf(frame).x : 0))}, y ${px(b.y - (frame ? boxOf(frame).y : 0))}${c.length ? `, colour ${c}` : ""} | inside: ${home ? `${q(home.name)}, element ${home.element}` : "no board"}`);
  }
  return out;
}
