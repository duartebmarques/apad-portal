// Path safety per OS (R11, security work): one place decides "is this path inside that folder" and "is this a
// safe name", for Linux and Windows. Windows paths are case-insensitive, accept both separators, have drive
// letters, UNC shares (\\server\share), the \\?\ long-path prefix, 8.3 short names (PROGRA~1), junctions and
// symlinks, alternate data streams (name:stream), reserved device names (CON, NUL, COM1…) and silently drop
// trailing dots/spaces. Everything is compared on the REAL path (links, junctions and short names resolved).
import { lstatSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

const WIN = process.platform === "win32";

/** Windows device namespace (\\.\, \\?\GLOBALROOT, \\?\Volume…) — never a project or config location. */
const DEVICE_NS = /^[\\/]{2}[.?][\\/](?![A-Za-z]:[\\/]|UNC[\\/])/i;

/** A path string APAD refuses before touching the disk. */
export function badPathReason(p: string, os: "win" | "posix" = WIN ? "win" : "posix"): string | null {
  if (!p || p.includes("\0")) return "empty or contains a NUL character";
  if (os === "posix") return null;
  if (DEVICE_NS.test(p)) return "a Windows device path";
  // the drive colon (C:) is the only colon allowed: any other means an alternate data stream (file:stream)
  const body = p.replace(/^[\\/]{2}\?[\\/](UNC[\\/])?/i, "").replace(/^[A-Za-z]:/, "");
  if (body.includes(":")) return "contains ':' (on Windows that names a hidden data stream, not a folder)";
  for (const part of body.split(/[\\/]+/)) if (part && part !== "." && part !== ".." && reservedOnWindows(part)) return `"${part}" is a reserved name on Windows`;
  return null;
}

/** CON, PRN, AUX, NUL, COM0-9, LPT0-9 (also with an extension or the superscript digits) are devices on Windows. */
export function reservedOnWindows(name: string): boolean {
  const stem = name.replace(/[. ]+$/, "").split(".")[0].trim();
  return /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])$/i.test(stem);
}

/** A name for a new folder that works on both systems (a copy of a project must open on either). */
export function nameProblem(name: string): string | null {
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) return "contains a character Windows does not allow in names (< > : \" / \\ | ? *)";
  if (/[. ]$/.test(name)) return "ends with a dot or space (Windows drops them)";
  if (reservedOnWindows(name)) return `"${name}" is a reserved name on Windows (CON, PRN, AUX, NUL, COM1…, LPT1…)`;
  return null;
}

/** A text of one line as shown and stored, when it may come from another computer: C0/C1 control characters and bidi
 *  controls dropped, whitespace runs one space, trimmed. "" for anything that is no text. */
export const plainText = (t: unknown): string => (typeof t !== "string" ? "" : t.replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim());

/** Real path: links, junctions and 8.3 short names resolved; the \\?\ prefix removed. null = does not exist. */
export function real(p: string): string | null {
  if (badPathReason(p)) return null;
  try {
    let r = realpathSync.native(p);
    if (WIN) r = r.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
    return r;
  } catch { return null; }
}

/** Comparison key: Windows compares case-insensitively with one separator. */
export const key = (p: string) => (WIN ? p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase() : p.replace(/\/+$/, ""));

/** Is `child` (a real path) strictly inside `root` (a real path)? */
export function inside(child: string, root: string): boolean {
  const c = key(child), r = key(root);
  return c.length > r.length && c.startsWith(r.endsWith(sep) ? r : r + sep);
}

export const samePath = (a: string, b: string) => key(a) === key(b);

/** A path in Claude Code's permission-rule form: `//` + the absolute path; on Windows the POSIX form Claude Code
 *  matches (`C:\\x` → `//c/x`). */
export const permPath = (p: string) => (WIN ? "//" + p.replace(/^([A-Za-z]):/, (_m, d: string) => d.toLowerCase()).replace(/\\/g, "/") : "/" + p).replace(/\/+$/, "");

/** The playbook's stamp contract step 10, and any copy that must not follow a link out of its source: the first part of `rel` (a path the stamp writes, "/"-separated) that is a link — or sits behind
 *  one — whose real place is outside `dir`, or a link that leads nowhere (a write would follow it); null = stays
 *  inside. A downloaded project may carry such a link (`agent` -> any folder of this computer). */
export function leavesFolder(dir: string, rel: string): string | null {
  const root = real(dir); if (!root) return null; // no folder yet: all of it is created
  let cur = dir; const seen: string[] = [];
  for (const part of rel.split("/")) {
    cur = join(cur, part); seen.push(part);
    try { lstatSync(cur); } catch { return null; } // nothing there: the rest is created inside
    const r = real(cur);
    if (!r || !(samePath(r, root) || inside(r, root))) return seen.join("/");
  }
  return null;
}
