// D105: Python 3 for the playbook's tools (sessions run them all the time) on a computer that has none — installed for
// this user only, never in the APAD folder, no administrator rights, no package manager:
//   Windows: the official embeddable build from python.org, SHA-256 checked against python.org's release data,
//            unpacked into %LOCALAPPDATA%\Programs\apad-python.
//   Linux:   a self-contained build from the python-build-standalone project (published by Astral on GitHub, the
//            builds `uv` installs), the `install_only_stripped` archive for this processor, SHA-256 checked against
//            the release's SHA256SUMS file, unpacked into $XDG_DATA_HOME/apad-python (default ~/.local/share).
//   bun server/python.ts install      (the Health task "Install Python"; prints plain progress)
// The playbook's tools need Python 3.7 or newer (subprocess.run(capture_output=, text=), stream.reconfigure()).
// Test switches (test runs only): APAD_TEST_PY_API = python.org's /api/v2/downloads base; APAD_TEST_PY_BASE = the
// python-build-standalone releases base (…/releases); APAD_TEST_PYTHON_DIRS = the only folders searched for a system Python.
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { limit, inTestRun, testSwitch } from "./testswitch";
const WIN = process.platform === "win32"; // (no import of ./os: os.ts asks this file where APAD's Python is)

export const PY_MIN: [number, number] = [3, 7];
export const PY_MIN_TEXT = `${PY_MIN[0]}.${PY_MIN[1]}`;
export const apadPythonDir = () => WIN
  ? join(process.env.LOCALAPPDATA || join(process.env.USERPROFILE || homedir(), "AppData", "Local"), "Programs", "apad-python")
  : join(process.env.XDG_DATA_HOME || join(process.env.HOME || homedir(), ".local", "share"), "apad-python");
const exeIn = (d: string) => WIN ? join(d, "python.exe") : join(d, "bin", "python3");
/** Written when APAD starts its own install at a start (D105): once, never again after a failure; Health stays the repair. */
export const pythonAutoMarker = (state: string) => join(state, "python-auto.json");
export const apadPython = () => { const p = exeIn(apadPythonDir()); return existsSync(p) ? p : null; };

/** "3.12.1" when this answer to `--version` is a Python 3 at least PY_MIN's, else null. */
export function versionIn(said: string): string | null {
  const m = said.match(/Python (\d+)\.(\d+)(?:\.(\d+))?/);
  return m && (+m[1] > PY_MIN[0] || (+m[1] === PY_MIN[0] && +m[2] >= PY_MIN[1])) ? `${m[1]}.${m[2]}${m[3] ? `.${m[3]}` : ""}` : null;
}
/** The version when argv runs and is a usable Python, else null (a Python 2 prints to stderr); `late`: called when it is
 *  there but did not answer within the limit (`ms`), which says nothing about what it is. */
const verCache = new Map<string, string | null>();
export function pythonVersion(argv: string[], late?: () => void, ms = limit(15000)): string | null {
  const key = argv.join("\0"); if (verCache.has(key)) return verCache.get(key)!;
  let v: string | null = null;
  try {
    const r = Bun.spawnSync([...argv, "--version"], { stdout: "pipe", stderr: "pipe", timeout: ms, windowsHide: true } as any);
    if ((r as any).exitedDueToTimeout) late?.();
    else if (r.exitCode === 0) v = versionIn(r.stdout.toString() + r.stderr.toString());
  } catch {}
  if (v) verCache.set(key, v); // only a working one is remembered: one installed later is found without a restart
  return v;
}

/** The folders searched for a system Python: PATH, or the test switch (empty = none). */
export const systemSearchPath = (): string | undefined => {
  const t = testSwitch("APAD_TEST_PYTHON_DIRS");
  if (t !== undefined) return t === "-" ? "" : t;
  return undefined; // Bun.which's own PATH
};

const plain = (e: unknown, site: string) => {
  const m = (e as Error).message;
  return new Error(`APAD could not install Python here (${/fetch|network|timed out|connect|HTTP|Unable to/i.test(m) ? `${site} could not be reached` : m}). Nothing was changed; APAD menu → Check APAD → Install Python tries again.`);
};
const get = async (u: string) => { const r = await fetch(u, { signal: AbortSignal.timeout(limit(300000)) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
/** The most a Python download may be (the builds are 10-60 MB); a bigger one is refused while it arrives. */
export const PY_MAX_DOWNLOAD = 150 * 1024 * 1024;
export async function download(u: string, max = PY_MAX_DOWNLOAD): Promise<Uint8Array> {
  const r = await get(u), tooBig = () => new Error(`the download is larger than ${max / 1024 / 1024} MB, more than a Python build is`);
  if (Number(r.headers.get("content-length") || 0) > max) throw tooBig();
  const parts: Uint8Array[] = []; let n = 0;
  for await (const c of r.body as any as AsyncIterable<Uint8Array>) { n += c.length; if (n > max) throw tooBig(); parts.push(c); }
  const b = new Uint8Array(n); let o = 0; for (const c of parts) { b.set(c, o); o += c.length; }
  return b;
}
/** Why this .tar.gz must not be unpacked (null = it may): read here, entry by entry, as tar would see it (ustar, GNU long
 *  names, pax paths), so no tar program's own defaults are relied on. Every entry is a file, a folder or a link under
 *  `root/`; no absolute name, no `..`; a link points inside `root/`; unpacked it is at most `maxOut` bytes. */
export function tarProblem(gz: Uint8Array, root: string, maxOut = 1024 * 1024 * 1024): string | null {
  let t: Uint8Array;
  try { t = require("node:zlib").gunzipSync(gz, { maxOutputLength: maxOut }); } catch { return "it does not unpack (or unpacks to more than a Python build is)"; }
  const dec = new TextDecoder(), str = (o: number, n: number) => { const e = t.subarray(o, o + n), z = e.indexOf(0); return dec.decode(z < 0 ? e : e.subarray(0, z)); };
  const num = (o: number, n: number) => parseInt(str(o, n).trim() || "0", 8);
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const inside = (p: string) => { const n = norm(p); return !/^\//.test(n) && !/^[a-zA-Z]:/.test(n) && !n.split("/").includes("..") && (n === root || n.startsWith(`${root}/`)); };
  let long = "", longLink = "", pax: Record<string, string> = {}, count = 0;
  for (let o = 0; o + 512 <= t.length;) {
    if (t.subarray(o, o + 512).every((x) => x === 0)) break; // the end
    const type = String.fromCharCode(t[o + 156] || 48), size = num(o + 124, 12), data = o + 512, next = data + Math.ceil(size / 512) * 512;
    if (!Number.isFinite(size) || size < 0 || next > t.length) return "it is cut short";
    if (type === "L") { long = str(data, size); o = next; continue; }
    if (type === "K") { longLink = str(data, size); o = next; continue; }
    if (type === "x" || type === "g") {
      const rec = dec.decode(t.subarray(data, data + size));
      for (const m of rec.matchAll(/\d+ (path|linkpath)=([^\n]*)\n/g)) if (type === "x") pax[m[1]] = m[2]; else return "it sets names for every entry";
      o = next; continue;
    }
    const prefix = str(o + 257, 6) === "ustar" ? str(o + 345, 155) : "";
    const name = pax.path ?? (long || (prefix ? `${prefix}/${str(o, 100)}` : str(o, 100))), link = pax.linkpath ?? (longLink || str(o + 157, 100));
    long = ""; longLink = ""; pax = {}; count++;
    if (!inside(name)) return `an entry is outside its folder (${name.slice(0, 120)})`;
    if (type === "2") { const n = norm(name), to = /^\//.test(link) ? link : `${n.split("/").slice(0, -1).join("/")}/${link}`;
      const parts: string[] = []; for (const x of to.split("/")) { if (x === "" || x === ".") continue; if (x === "..") { if (!parts.length) return `a link points outside its folder (${name.slice(0, 120)})`; parts.pop(); } else parts.push(x); }
      if (/^\//.test(link) || !inside(parts.join("/"))) return `a link points outside its folder (${name.slice(0, 120)})`; }
    else if (type === "1") { if (!inside(link)) return `a link points outside its folder (${name.slice(0, 120)})`; }
    else if (type !== "0" && type !== "5" && type !== "7") return `an entry is neither a file, a folder nor a link (${name.slice(0, 120)})`;
    o = next;
  }
  return count ? null : "it is empty";
}
const sha256 = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

/** Installs it and returns the program; throws an Error with a plain sentence. */
export async function installPython(say: (s: string) => void = () => {}): Promise<string> {
  const have = apadPython(); if (have && pythonVersion([have])) return have;
  // a test run never downloads from the real publishers: only from a stand-in it names
  if (inTestRun() && !testSwitch(WIN ? "APAD_TEST_PY_API" : "APAD_TEST_PY_BASE")) throw new Error("APAD could not install Python here (downloads from the internet are switched off in a test run). Nothing was changed.");
  if (WIN) return installWindows(say);
  if (process.platform === "linux") return installLinux(say);
  throw new Error("APAD installs Python by itself on Windows and Linux. Install Python 3 with your system's own installer.");
}

/** Moves the unpacked folder into place (APAD's own folder: a broken or half-copied earlier one is replaced). */
function place(from: string, dst: string) {
  rmSync(dst, { recursive: true, force: true }); mkdirSync(join(dst, ".."), { recursive: true });
  try { renameSync(from, dst); } catch { cpSync(from, dst, { recursive: true }); }
}

async function installWindows(say: (s: string) => void): Promise<string> {
  const api = testSwitch("APAD_TEST_PY_API") ?? "https://www.python.org/api/v2/downloads";
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  const dst = apadPythonDir(), tmp = join(tmpdir(), `apad-python-${process.pid}`);
  try {
    const rels = ((await (await get(`${api}/release/?is_published=true&pre_release=false&version=3`)).json()) as any[])
      .filter((x) => /^Python 3\.\d+\.\d+$/.test(x.name)).sort((a, b) => String(b.release_date).localeCompare(String(a.release_date)));
    let file: any = null, rel: any = null;
    for (const x of rels.slice(0, 20)) { // security-only releases have no Windows builds: the newest one that has
      const id = String(x.resource_uri).match(/\/release\/(\d+)\/?$/)?.[1]; if (!id) continue;
      const files = (await (await get(`${api}/release_file/?release=${id}`)).json()) as any[];
      file = files.find((f) => String(f.url).endsWith(`-embed-${arch}.zip`) && /^[0-9a-f]{64}$/.test(f.sha256_sum ?? ""));
      if (file) { rel = x; break; }
    }
    if (!file) throw new Error("python.org lists no Windows build to download");
    say(`Downloading ${rel.name} (official build from python.org, for your user only)…\n`);
    const bytes = await download(file.url);
    if (sha256(bytes) !== file.sha256_sum) throw new Error("the download did not match the checksum python.org publishes");
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(join(tmp, "x"), { recursive: true });
    writeFileSync(join(tmp, "p.zip"), bytes);
    const x = Bun.spawnSync([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), "-xf", join(tmp, "p.zip"), "-C", join(tmp, "x")], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    if (x.exitCode !== 0 || !existsSync(join(tmp, "x", "python.exe"))) throw new Error("the download could not be unpacked");
    place(join(tmp, "x"), dst);
    say(`Python installed (${exeIn(dst)}).\n`);
    return exeIn(dst);
  } catch (e) { throw plain(e, "python.org"); }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The newest stable CPython build for this processor named in a release's SHA256SUMS (null = none). */
export function pickLinuxBuild(sums: string, arch: string, libc: "gnu" | "musl") {
  let best: { sha: string; name: string; tag: string; v: number[] } | null = null;
  const re = new RegExp(`^([0-9a-f]{64})\\s+\\*?(cpython-(\\d+)\\.(\\d+)\\.(\\d+)\\+(\\d+)-${arch}-unknown-linux-${libc}-install_only_stripped\\.tar\\.gz)$`);
  for (const l of sums.split(/\r?\n/)) {
    const m = l.trim().match(re); if (!m) continue; // a pre-release (3.16.0a2) or a free-threaded build does not match
    const v = [+m[3], +m[4], +m[5]];
    if (v[0] !== 3 || v[1] < PY_MIN[1]) continue;
    if (!best || v[0] > best.v[0] || (v[0] === best.v[0] && (v[1] > best.v[1] || (v[1] === best.v[1] && v[2] > best.v[2])))) best = { sha: m[1], name: m[2], tag: m[6], v };
  }
  return best;
}

async function installLinux(say: (s: string) => void): Promise<string> {
  const base = (testSwitch("APAD_TEST_PY_BASE") ?? "https://github.com/astral-sh/python-build-standalone/releases").replace(/\/+$/, "");
  const site = testSwitch("APAD_TEST_PY_BASE") ? "the download server" : "GitHub";
  const arch = process.arch === "x64" ? "x86_64" : process.arch === "arm64" ? "aarch64" : null;
  if (!arch) throw new Error(`APAD has no Python build to install for this processor (${process.arch}). Install Python 3 with your system's own installer.`);
  const libc = existsSync(`/lib/ld-musl-${arch}.so.1`) && !existsSync("/lib64/ld-linux-x86-64.so.2") && !existsSync("/lib/ld-linux-aarch64.so.1") ? "musl" : "gnu";
  const dst = apadPythonDir(), tmp = join(dst, "..", `.apad-python-${process.pid}`);
  try {
    const sums = await (await get(`${base}/latest/download/SHA256SUMS`)).text();
    const b = pickLinuxBuild(sums, arch, libc);
    if (!b) throw new Error("the newest release lists no build for this computer");
    say(`Downloading Python ${b.v.join(".")} (a self-contained build from the python-build-standalone project, for your user only)…\n`);
    const bytes = await download(`${base}/download/${b.tag}/${encodeURIComponent(b.name)}`);
    if (sha256(bytes) !== b.sha) throw new Error("the download did not match the checksum its publisher lists");
    const bad = tarProblem(bytes, "python"); if (bad) throw new Error(`the download was not unpacked: ${bad}`);
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(join(tmp, "x"), { recursive: true });
    writeFileSync(join(tmp, "p.tar.gz"), bytes);
    const x = Bun.spawnSync(["tar", "-xzf", join(tmp, "p.tar.gz"), "-C", join(tmp, "x"), "--no-same-owner"], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); // (Linux only)
    if (x.exitCode !== 0 || !existsSync(exeIn(join(tmp, "x", "python")))) throw new Error("the download could not be unpacked");
    if (!pythonVersion([exeIn(join(tmp, "x", "python"))])) throw new Error("the downloaded Python does not run on this computer");
    place(join(tmp, "x", "python"), dst);
    say(`Python installed (${exeIn(dst)}).\n`);
    return exeIn(dst);
  } catch (e) { throw plain(e, site); }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

if (import.meta.main && process.argv[2] === "install") {
  try { const h = apadPython(); if (h && pythonVersion([h])) console.log(`Python is already installed (${h}).`); else await installPython((s) => process.stdout.write(s)); process.exit(0); }
  catch (e) { console.log((e as Error).message); process.exit(1); }
}
