// D119 A plain .zip of a program folder for people: unpacked by the system's own tools (File Explorer, a Linux file
// manager), never by APAD. Deflate from node:zlib, no dependency. Entries are UTF-8 names under one top folder, made
// "on Unix" so Linux unpackers keep each file's mode (the program's start scripts stay executable); Windows ignores
// it. One fixed time for every entry (the commit's), so the same commit always gives the same bytes. No zip64: a
// program is far below 4 GB and 65535 files, which zip() refuses to pass.
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipFile { path: string; data: Uint8Array; exec: boolean }

/** DOS date and time (2-second steps, local fields taken from UTC so every computer writes the same bytes). */
function dos(d: Date): { time: number; date: number } {
  const y = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}

/** The zip of `files`, each placed under `top/` (no leading or trailing slash). */
export function zip(files: ZipFile[], top: string, when: Date): Uint8Array {
  if (files.length > 65000) throw new Error("too many files for a plain zip");
  const { time, date } = dos(when);
  const local: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const f of sorted) {
    const name = Buffer.from(`${top}/${f.path}`, "utf8");
    const raw = Buffer.from(f.data), packed = deflateRawSync(raw, { level: 9 });
    const store = packed.length >= raw.length, body = store ? raw : packed, method = store ? 0 : 8;
    const crc = crc32(raw) >>> 0;
    if (off + 30 + name.length + body.length > 0xffffffff) throw new Error("too large for a plain zip");
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34); c.writeUInt16LE(0, 36);
    c.writeUInt32LE(((0o100000 | (f.exec ? 0o755 : 0o644)) << 16) >>> 0, 38); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(0, 4); e.writeUInt16LE(0, 6); e.writeUInt16LE(sorted.length, 8);
  e.writeUInt16LE(sorted.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); e.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...local, cd, e]));
}
