// Test stand-in for Bun's release download (D77): serves `SHASUMS256.txt` and `<asset>.zip` for every official asset
// name, each zip holding `<asset>/bun` and `<asset>/bun.exe` (a stored zip, no compression; the bytes given).
// `bad: true` publishes wrong checksums. Used by the selftest and the launch test through APAD_BUN_BASE_URL.
import { createHash } from "node:crypto";

export function storedZip(files: Record<string, Uint8Array>): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = []; let off = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = new TextEncoder().encode(name), crc = Bun.hash.crc32(data) >>> 0;
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 10, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, n.length, true);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 0x031e, true); c.setUint16(6, 10, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, n.length, true); c.setUint32(38, (0o100755 << 16) >>> 0, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), n, data); central.push(new Uint8Array(c.buffer), n); off += 30 + n.length + data.length;
  }
  const cs = central.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Object.keys(files).length, true); e.setUint16(10, Object.keys(files).length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Uint8Array(Buffer.concat([...parts, ...central, new Uint8Array(e.buffer)]));
}

const ASSETS = ["linux-x64", "linux-x64-baseline", "linux-aarch64", "windows-x64", "windows-x64-baseline", "windows-aarch64"].map((a) => `bun-${a}`);
/** A local mirror; `hits` counts the zips served. Stop it with `.stop()`. */
/** `real`: one asset whose runtime is a real one (D79: the self-check must be able to run it), e.g. this computer's. */
export function bunMirror(bin: Uint8Array, o: { bad?: boolean; real?: { asset: string; name: string; bytes: Uint8Array } } = {}) {
  const zips = new Map(ASSETS.map((a) => [a, o.real?.asset === a ? storedZip({ [`${a}/${o.real.name}`]: o.real.bytes }) : storedZip({ [`${a}/bun`]: bin, [`${a}/bun.exe`]: bin })]));
  const sums = ASSETS.map((a) => `${o.bad ? "0".repeat(64) : createHash("sha256").update(zips.get(a)!).digest("hex")}  ${a}.zip`).join("\n") + "\n";
  const st = { hits: 0, paths: [] as string[] };
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(r) {
    const p = new URL(r.url).pathname; st.paths.push(p);
    if (p.endsWith("/SHASUMS256.txt")) return new Response(sums);
    const m = p.match(/\/(bun-[a-z0-9-]+)\.zip$/); if (m && zips.has(m[1])) { st.hits++; return new Response(zips.get(m[1])!); }
    return new Response("not found", { status: 404 });
  } });
  return { url: `http://127.0.0.1:${srv.port}`, stats: st, stop: () => srv.stop(true) };
}
/** Fake runtime bytes: big enough to count as a runtime (over 1 MB), recognisable in a test. */
export const fakeBin = (tag = "fake-bun") => { const b = new Uint8Array(1_200_000); b.set(new TextEncoder().encode(tag)); return b; };
