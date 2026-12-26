// D101 (f) The user's devices, by the names the user gave them: `devices/<device id>.json` on the private notes
// repository's `main`, one file per device, written only by that device (or removed from the page), so two devices never
// edit one file: {"name":"Desk","system":"linux","seen":"2026-12-22","was":["desk-old"]}. `seen` = the last day it
// synced; `was` = its earlier names and ids (a renamed device, a machine set up again, the name in a folder's `.here`);
// `off`, only where there are any = the projects its user stopped there, so that the others can say so.
// The id is a hash of the computer's own id, never stored here and never the id itself: two APAD folders on one computer
// are one device, an APAD folder carried to another computer becomes that computer. What this file reads was written by
// other computers: names are cleaned on every read, entries that do not fit are skipped; whoever shows a name escapes it.
// Reading, judging and wording only; what is written goes through notes.ts (keepDevice, removeDevice).
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { machineId } from "./os";
import { nameProblem, plainText } from "./paths";

export type System = "linux" | "windows" | "mac" | "other";
export interface Device { id: string; name: string; system: System; /** YYYY-MM-DD, "" = not known */ seen: string; was: string[]; /** ids of the projects whose notes its user stopped there; none = no such, or an older APAD */ off?: string[] }
export const NAME_MAX = 40, WAS_MAX = 50, OFF_MAX = 500;
export const DEVICE_FILE = /^devices\/([0-9a-f]{12})\.json$/;
export const deviceFile = (id: string) => `devices/${id}.json`;

let here = "";
/** This computer's device id: the first 12 hex digits of a hash of its own id. */
export function deviceId(machine?: string): string {
  const hash = (m: string) => createHash("sha256").update(`apad-notes:${m}`).digest("hex").slice(0, 12);
  if (machine !== undefined) return hash(machine);
  if (process.env.APAD_TEST_MACHINE) return hash(machineId());
  return (here ||= hash(machineId())); // on Windows a program is started to read it: once
}
export const thisSystem = (): System => (process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : process.platform === "linux" ? "linux" : "other");
export const today = () => new Date().toISOString().slice(0, 10);

/** Why a name cannot be a device's name, as a sentence; null = it can. */
export function nameIssue(name: string): string | null {
  const n = [...name.trim()].length;
  if (!n) return "Give this computer a name.";
  if (n > NAME_MAX) return `A name can have at most ${NAME_MAX} characters; this one has ${n}.`;
  if (plainText(name) !== name.trim()) return "This name has a character that cannot be shown. Use letters, digits, single spaces and signs.";
  return /[\p{L}\p{N}]/u.test(name) ? null : "A name needs at least one letter or digit.";
}
/** Two names are the same whatever their letter case. */
const key = (s: string) => s.normalize("NFC").toLowerCase();
const cut = (s: unknown) => [...plainText(s)].slice(0, NAME_MAX).join("").trim();

export function parseDevice(id: string, text: string): Device | null {
  let j: any; try { j = JSON.parse(text); } catch { return null; }
  const name = cut(j?.name); if (!name || nameIssue(name)) return null;
  const was = (Array.isArray(j.was) ? j.was : []).map(cut).filter((w: string) => w && w !== name);
  const off = (Array.isArray(j.off) ? j.off : []).filter((x: unknown) => typeof x === "string" && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(x));
  return { id, name, system: ["linux", "windows", "mac"].includes(j.system) ? j.system : "other", seen: typeof j.seen === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.seen) ? j.seen : "", was: [...new Set<string>(was)].slice(0, WAS_MAX), ...offOf(off) };
}
/** The stopped projects as they stand in an entry: none = no such field, so an entry without them reads as it always did. */
export const offOf = (ids: string[]): { off?: string[] } => (ids.length ? { off: [...new Set(ids)].sort().slice(0, OFF_MAX) } : {});
export const deviceText = (d: Device) => JSON.stringify({ name: d.name, system: d.system, seen: d.seen, was: d.was, ...offOf(d.off ?? []) }) + "\n";
/** The devices in a clone of `main` (its folder), by name. */
export function readDevices(reg: string): Device[] {
  const dir = join(reg, "devices"), out: Device[] = [];
  let names: string[] = []; try { names = lstatSync(dir).isDirectory() ? readdirSync(dir) : []; } catch {}
  for (const f of names) {
    const id = `devices/${f}`.match(DEVICE_FILE)?.[1], p = join(dir, f); if (!id) continue;
    try { const s = lstatSync(p); if (!s.isFile() || s.size > 16_384) continue; const d = parseDevice(id, readFileSync(p, "utf8")); if (d) out.push(d); } catch {}
  }
  return out.sort((a, b) => key(a.name).localeCompare(key(b.name)) || (a.id < b.id ? -1 : 1));
}

/** Another device that has this name (`except` = ids that are this very machine). */
export const namedAs = (devices: Device[], name: string, except: string[]) => devices.find((d) => !except.includes(d.id) && key(d.name) === key(name));
/** This device's entry as it should stand: named `name`, seen on `day`. `sameAs` = the id of an entry that is this very
 *  machine, set up again (that one goes, its names and id are kept here). A name another device has → that device. */
export function entryFor(devices: Device[], me: { id: string; system: System; day: string }, o: { name: string; sameAs?: string; was?: string[] }): { entry: Device; gone: string[] } | { clash: Device } {
  const name = o.name.trim(), prev = devices.find((d) => d.id === me.id), old = o.sameAs && o.sameAs !== me.id ? devices.find((d) => d.id === o.sameAs) : undefined;
  const clash = namedAs(devices, name, [me.id, ...(old ? [old.id] : [])]); if (clash) return { clash };
  const was = [prev?.name, ...(prev?.was ?? []), old?.name, old?.id, ...(old?.was ?? []), ...(o.was ?? []).map(cut)].filter((w): w is string => !!w && w !== name && w !== me.id);
  return { entry: { id: me.id, name, system: me.system, seen: prev && prev.seen > me.day ? prev.seen : me.day, was: [...new Set(was)].slice(0, WAS_MAX), ...offOf(prev?.off ?? []) }, gone: old ? [old.id] : [] };
}

/** This device's entry recorded here and never sent (`mine`, made from `base`), put on GitHub's (`there`), which another
 *  APAD folder of this computer may have written since: its name stands, unless only the unsent one is a rename, and so do its stopped
 *  projects (what the user stopped or started here is written anew after it: notes.ts, openRound). */
export function unsentEntry(mine: Device, base: Device | null, there: Device | null): Device {
  if (!there) return mine;
  const renamed = !!base && mine.name !== base.name && there.name === base.name, name = renamed ? mine.name : there.name;
  const was = [...(renamed ? [there.name] : []), ...there.was, ...(renamed ? [] : [mine.name]), ...mine.was].filter((w) => w !== name);
  return { id: mine.id, system: mine.system, name, seen: mine.seen > there.seen ? mine.seen : there.seen, was: [...new Set(was)].slice(0, WAS_MAX), ...offOf(there.off ?? []) };
}

/** A commit's author as APAD writes it: the name, and the device by its id. */
export const deviceEmail = (id: string) => `apad-${id}@invalid`;
/** The device that recorded a version: by the id in the author's address, else by a name it has or had (an older APAD
 *  wrote only the `.here` name). null = none, or more than one could be meant: the author's name is then shown as written. */
export function deviceOf(devices: Device[], author: { name: string; email: string }): Device | null {
  const id = author.email.match(/^apad-([0-9a-f]{12})@invalid$/)?.[1];
  if (id) { const d = devices.find((x) => x.id === id) ?? devices.find((x) => x.was.includes(id)); if (d) return d; }
  const n = key(plainText(author.name)); if (!n) return null;
  for (const has of [(d: Device) => key(d.name) === n, (d: Device) => d.was.some((w) => key(w) === n)]) { const hit = devices.filter(has); if (hit.length) return hit.length === 1 ? hit[0] : null; }
  return null;
}

// ---------------- words ----------------
const SYSTEM: Record<System, string> = { linux: "Linux", windows: "Windows", mac: "macOS", other: "another system" };
/** A device's name as shown: two that chose the same name while apart are told apart by their system, then their id. */
export function shownName(devices: Device[], d: Device): string {
  const same = devices.filter((x) => x.id !== d.id && key(x.name) === key(d.name));
  return !same.length ? d.name : `${d.name} (${SYSTEM[d.system]}${same.some((x) => x.system === d.system) ? `, ${d.id.slice(0, 4)}` : ""})`;
}
/** "this machine (Desk)" or "Pocket": where a sentence names a device. */
export const machineWords = (devices: Device[], d: Device, me: string) => (d.id === me ? `this computer (${d.name})` : shownName(devices, d));
/** "on this machine (Desk)" or "on Pocket". */
export const onMachine = (devices: Device[], d: Device, me: string) => `on ${machineWords(devices, d, me)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayWords = (day: string) => { const [y, m, d] = day.split("-").map(Number); return MONTHS[m - 1] && d ? `${MONTHS[m - 1]} ${d}${y === new Date().getUTCFullYear() ? "" : `, ${y}`}` : ""; };
export const clashWords = (d: Device) => `${d.name} is already the name of another of your devices (${[SYSTEM[d.system], dayWords(d.seen) && `last seen ${dayWords(d.seen)}`].filter(Boolean).join(", ")}).`;

/** The first of these that can be a name: this device's entry, the settings' name, a notes folder's `.here`, the
 *  computer's own name. */
export const suggestName = (candidates: (string | undefined)[]) => candidates.map((x) => (x ?? "").trim()).find((x) => x && !nameIssue(x)) ?? "";
/** `name`, or where another device has it "Desk 2", "Desk 3" and so on: the first that is free. */
export function freeName(devices: Device[], me: string, name: string): string {
  for (let n = 1; name; n++) { const end = n === 1 ? "" : ` ${n}`, x = [...name].slice(0, NAME_MAX - end.length).join("").trim() + end; if (!namedAs(devices, x, [me])) return x; }
  return "";
}
/** The name as a part of a file name on every system (a new folder's `.here`, so `handoff/<name>.md`). */
export function fileSafe(name: string): string {
  const s = name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "").slice(0, 64).replace(/[-._]+$/, "");
  return !s ? "device" : nameProblem(s) ? `device-${s}` : s;
}
