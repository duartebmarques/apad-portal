// Per-machine integration (R10): "Start APAD when this computer starts" (systemd user service where available,
// XDG autostart otherwise) and "Add APAD to the app menu / desktop". Off by default.
// Safety (QE-03): APAD only ever deletes files it provably wrote — fixed names (apad-<id>.*), in the known
// directories, carrying a marker that names an APAD folder of THIS machine; a record from another machine or
// naming other paths is ignored and reported. Robustness (QE-08/11): every entry runs a small APAD-written
// helper (`$XDG_DATA_HOME/apad/entry.sh <id> <mode>`); the folder path lives in `<id>.folder`, never in Exec/
// ExecStart, so any folder name works; when the folder is gone the helper offers to remove the entries.
// Windows (R11): Start-menu + desktop shortcuts and a Startup-folder shortcut (per user), all running
// `wscript entry.vbs <id> <mode>` from %LOCALAPPDATA%\apad — same record / marker / removal / repair rules; the
// marker is in the shortcut's comment (Description), the folder path in <id>.folder (UTF-16), never a token.
// CLI (developers): bun server/integration.ts status | autostart on|off | menu on|off | repair  [--state DIR]
import { limit } from "./testswitch";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { APAD_DIR } from "./config";
import { checkWrite, isDir, kind, MANIFEST_NAME, PERSONAL_NAME, where } from "./layout";
import { machineId, runQuiet, WIN } from "./os";
import { inside, real, samePath } from "./paths";

type Feature = "autostart" | "menu";
interface Rec { kind?: "systemd" | "xdg" | "startup"; files: string[]; unit?: string; at: string }
export interface Integration { apadDir: string; machine: string; autostart?: Rec; menu?: Rec }

const HOME = () => (WIN ? process.env.USERPROFILE : process.env.HOME) || homedir();
const cfgHome = () => process.env.XDG_CONFIG_HOME || join(HOME(), ".config");
const dataHome = () => WIN ? (process.env.LOCALAPPDATA || join(HOME(), "AppData", "Local")) : process.env.XDG_DATA_HOME || join(HOME(), ".local", "share");
const apadData = () => join(dataHome(), "apad");
export const machine = machineId;
export const idOf = (dir = APAD_DIR) => createHash("sha1").update(WIN ? dir.toLowerCase() : dir).digest("hex").slice(0, 8);
/** Is `dir` an APAD someone uses, which no test may touch: no development checkout, no copy in the temp folder, and either
 *  started by this system's APAD entry or holding a program manifest and its owner's folder (seen to be there, not read). */
export function isInstalled(dir: string): boolean {
  const d = real(dir); if (!d || kind(d) === "dev" || inside(d, real(tmpdir()) ?? tmpdir())) return false;
  return existsSync(join(apadData(), `${idOf(d)}.folder`)) || (existsSync(join(d, MANIFEST_NAME)) && isDir(join(d, PERSONAL_NAME)));
}
// Windows folders (per user)
const winPrograms = () => join(process.env.APPDATA || join(HOME(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs");
const winStartup = () => join(winPrograms(), "Startup");
let winDesk: string | null | undefined;
function winDesktop(): string | null {
  if (process.env.APAD_TEST_DESKTOP !== undefined) return process.env.APAD_TEST_DESKTOP || null; // tests
  if (winDesk === undefined) { // the real Desktop (may be redirected, e.g. to OneDrive)
    const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "[Environment]::GetFolderPath('Desktop')"], 15000);
    winDesk = r.out.trim() && existsSync(r.out.trim()) ? r.out.trim() : null;
  }
  return winDesk;
}
const MARK = "X-APAD-Entry"; // desktop key / systemd comment; value = id

function run(argv: string[]) {
  try { const r = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe", timeout: limit(10000), windowsHide: true } as any); return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }; }
  catch { return { ok: false, out: "", err: "not found" }; }
}
const systemdUser = () => !!Bun.which("systemctl") && run(["systemctl", "--user", "show-environment"]).ok;
function desktopDir(): string | null {
  const x = Bun.which("xdg-user-dir") ? run(["xdg-user-dir", "DESKTOP"]).out : "";
  const d = x && x !== HOME() ? x : join(HOME(), "Desktop");
  return existsSync(d) ? d : null;
}
const knownDirs = () => WIN ? [winPrograms(), winStartup(), apadData(), ...(winDesktop() ? [winDesktop()!] : [])] : [join(cfgHome(), "systemd", "user"), join(cfgHome(), "autostart"), join(dataHome(), "applications"), apadData(), ...(desktopDir() ? [desktopDir()!] : [])];

// ---- escaping (QE-11) ----
/** Desktop Entry: one argument, quoted; `"` `` ` `` `$` `\` escaped inside quotes, then string-level `\` doubled, `%` → `%%`. */
export const desktopArg = (a: string) => ('"' + a.replace(/["`$\\]/g, (c) => "\\" + c) + '"').replace(/\\/g, "\\\\").replace(/%/g, "%%");
/** systemd: quoted word; `\` and `"` escaped, `%` → `%%` (specifiers), `$` → `$$` (variable expansion). */
export const systemdArg = (a: string) => '"' + a.replace(/[\\"]/g, (c) => "\\" + c).replace(/%/g, "%%").replace(/\$/g, "$$$$") + '"';
const iniValue = (s: string) => s.replace(/[\r\n]/g, " ").replace(/\\/g, "\\\\");

const file = (state: string) => join(state, "integration.json");
function load(state: string): Integration | null { try { return JSON.parse(readFileSync(file(state), "utf8")); } catch { return null; } }
function save(state: string, r: Integration) { checkWrite(state, "integration record"); mkdirSync(state, { recursive: true }); writeFileSync(file(state), JSON.stringify(r, null, 1), { mode: 0o600 }); }

/** A record this folder left before it was moved/copied (archived to PERSONAL/state/foreign-*), same machine. */
function previous(state: string): Integration | null {
  let best: Integration | null = null;
  try {
    for (const n of readdirSync(state).filter((n) => n.startsWith("foreign-")).sort()) {
      try { const r = JSON.parse(readFileSync(join(state, n, "integration.json"), "utf8")) as Integration; if (r.machine === machine() && (r.autostart || r.menu)) best = r; } catch {}
    }
  } catch {}
  return best;
}

/** QE-03: may APAD delete this path? Known dir + APAD name + marker naming the expected id. */
function provablyOurs(path: string, id: string): boolean {
  const p = resolve(path);
  if (!knownDirs().some((d) => samePath(dirname(p), resolve(d)))) return false;
  const base = p.split(/[\\/]/).pop()!;
  if (WIN) { // shortcut: APAD's name + the marker in its comment (UTF-16 inside the .lnk)
    if (/^[0-9a-f]{8}\.(folder|files)$/i.test(base)) return base.toLowerCase().startsWith(id);
    if (base.toLowerCase() !== `apad-${id}.lnk`) return false;
    try { return readFileSync(p).includes(Buffer.from(`${MARK}=${id}`, "utf16le")); } catch { return false; }
  }
  if (!new RegExp(`^apad-${id}\\.(desktop|service)$|^${id}\\.(folder|files)$`).test(base)) return false;
  try { const t = readFileSync(p, "utf8"); return base.endsWith(".folder") || base.endsWith(".files") ? true : t.includes(`${MARK}=${id}`) || t.includes(`# ${MARK} ${id}`); } catch { return false; }
}

export function status(state: string) {
  const cur = load(state);
  const foreign = cur && cur.machine !== machine() ? cur : null; // another machine's record: never acted on
  const mine = cur && !foreign ? cur : null;
  const prev = mine && mine.apadDir !== APAD_DIR ? mine : !mine ? previous(state) : null;
  const live = (r?: Rec) => !!r && r.files.every((f) => existsSync(f));
  const here = mine?.apadDir === APAD_DIR ? mine : null;
  return {
    autostart: !!here?.autostart, autostartKind: here?.autostart?.kind ?? (WIN ? "startup" : systemdUser() ? "systemd" : "xdg"),
    menu: !!here?.menu,
    broken: !!here && ((!!here.autostart && !live(here.autostart)) || (!!here.menu && !live(here.menu))),
    moved: prev ? { from: prev.apadDir, autostart: !!prev.autostart, menu: !!prev.menu } : null,
    ignored: foreign ? "a record from another computer was found in this folder's state and ignored" : null,
    desktopDir: WIN ? winDesktop() : desktopDir(),
  };
}

// <id>.folder / <id>.files are shared by both switches of one folder (QH-03): a switch removes them only when
// the other one is off; entry.sh / entry.vbs are shared by every APAD folder of this user (QH-04): removed with
// the apad data folder (if empty) once no <id>.folder / <id>.files of any folder remains.
const sharedOf = (id: string) => [join(apadData(), `${id}.folder`), join(apadData(), `${id}.files`)];
const isShared = (f: string, id: string) => sharedOf(id).some((s) => samePath(resolve(f), s));
// Windows: UTF-16 with BOM, the encoding VBScript reads without loss (non-ASCII folder names)
const writeList = (p: string, t: string) => WIN ? writeFileSync(p, "\ufeff" + t.replace(/\n/g, "\r\n"), { encoding: "utf16le" }) : writeFileSync(p, t);
const readList = (p: string) => { const b = readFileSync(p); return (b[0] === 0xff && b[1] === 0xfe ? b.subarray(2).toString("utf16le") : b.toString("utf8")).replace(/\r/g, ""); };

function remove(r: Rec | undefined, id: string, report: string[], keepShared = false) {
  if (!r) return;
  if (r.kind === "systemd" && r.unit === `apad-${id}.service`) run(["systemctl", "--user", "disable", r.unit]);
  for (const f of r.files) {
    if (isShared(f, id) && keepShared) continue;
    if (provablyOurs(f, id)) rmSync(f, { force: true });
    else if (existsSync(f)) report.push(`not removed (not provably written by APAD): ${f}`);
  }
  if (keepShared) { // the other switch still uses <id>.files: drop only this switch's entries from it
    const lf = sharedOf(id)[1];
    try { if (existsSync(lf)) writeList(lf, readList(lf).split("\n").filter((x) => x && !r.files.some((f) => samePath(f, x))).join("\n") + "\n"); } catch {}
  }
  if (r.kind === "systemd") run(["systemctl", "--user", "daemon-reload"]);
}

/** QH-04: the shared helper goes when no APAD folder of this user uses it any more; the folder only if empty. */
function tidy() {
  const d = apadData();
  let names: string[]; try { names = readdirSync(d); } catch { return; }
  if (names.some((n) => /^[0-9a-f]{8}\.(folder|files)$/i.test(n))) return;
  for (const h of ["entry.sh", "entry.vbs"]) {
    const p = join(d, h);
    try { if (readList(p).includes(`${MARK} helper`)) rmSync(p, { force: true }); } catch {}
  }
  try { if (readdirSync(d).length === 0) rmdirSync(d); } catch {}
}

const ENTRY_SH = `#!/bin/sh
# ${MARK} helper — written by APAD; runs APAD for an app-menu / desktop / autostart entry.
# usage: entry.sh <id> open|start|start-d   (the APAD folder path is in <id>.folder next to this file)
here="$(dirname "$0")"; id="$1"; mode="$2"
d="$(cat "$here/$id.folder" 2>/dev/null)"
if [ -n "$d" ] && [ -f "$d/apad" ]; then
  case "$mode" in open) exec bash "$d/apad" open;; start) exec bash "$d/apad" start;; *) exec bash "$d/apad" start -d;; esac
fi
n="\${d##*/}"; [ -n "$n" ] || n=APAD # QF-04: the folder's name, not a long raw path
m="The APAD folder \\"$n\\" that this entry belongs to is no longer where it was. Remove APAD's app-menu, desktop and autostart entries for it from this computer?"
ask() { if [ -n "\${APAD_TEST_NO_OPEN:-}" ]; then echo "apad: APAD_TEST_NO_OPEN — would open a question window: $m" >&2; return 1; fi; kdialog --title APAD --yesno "$m" 2>/dev/null || zenity --question --title=APAD --text="$m" 2>/dev/null; }
if [ "$mode" != start ] && ask; then
  while IFS= read -r f; do
    case "$f" in */apad-"$id".desktop|*/apad-"$id".service) grep -q "${MARK}" "$f" 2>/dev/null && rm -f "$f";; esac
  done < "$here/$id.files"
  systemctl --user disable "apad-$id.service" >/dev/null 2>&1
  rm -f "$here/$id.folder" "$here/$id.files"
elif [ -z "\${APAD_TEST_NO_OPEN:-}" ]; then
  notify-send -a APAD APAD "The APAD folder \\"$n\\" for this entry is no longer where it was. If you moved it, double-click APAD in its new place: APAD then fixes its entries. Otherwise remove this entry like any other app-menu entry (right-click it → Remove or Hide)." 2>/dev/null
fi
exit 0
`;

const ENTRY_VBS = `' ${MARK} helper - written by APAD; runs APAD for a Start-menu / desktop / Startup shortcut.
' usage: wscript entry.vbs <id> open|start-d   (the APAD folder path is in <id>.folder next to this file)
Option Explicit
Dim fso, sh, here, id, mode, d, n, launcher, f, lf, lnk, m, gl, ans
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
id = WScript.Arguments(0) : mode = WScript.Arguments(1)
d = ""
If fso.FileExists(here & "\\" & id & ".folder") Then
  Set f = fso.OpenTextFile(here & "\\" & id & ".folder", 1, False, -1) : d = Trim(Replace(Replace(f.ReadAll, vbCr, ""), vbLf, "")) : f.Close
End If
launcher = d & "\\Start APAD (Windows).vbs"
If d <> "" And fso.FileExists(launcher) Then
  If mode = "open" Then sh.Run "wscript.exe //nologo """ & launcher & """", 0, False Else sh.Run "wscript.exe //nologo """ & launcher & """ /background", 0, False
  WScript.Quit 0
End If
n = fso.GetFileName(d) : If n = "" Then n = "APAD"
m = "The APAD folder """ & n & """ that this shortcut belongs to is no longer where it was. Remove APAD's Start-menu, desktop and Startup shortcuts for it from this computer?"
gl = sh.ExpandEnvironmentStrings("%APAD_GUI_LOG%")
If mode = "start-d" Then WScript.Quit 0
If gl <> "%APAD_GUI_LOG%" Then
  Set f = fso.OpenTextFile(gl, 8, True, -1) : f.WriteLine "question " & m : f.Close
  ans = (sh.ExpandEnvironmentStrings("%APAD_GUI_ANSWER%") = "yes")
ElseIf sh.ExpandEnvironmentStrings("%APAD_TEST_NO_OPEN%") <> "%APAD_TEST_NO_OPEN%" Then
  ans = False ' QJ-14 test switch: no window (a hidden script has no log; nothing is changed)
Else
  ans = (MsgBox(m, vbYesNo + vbQuestion, "APAD") = vbYes)
End If
If Not ans Then WScript.Quit 0
If fso.FileExists(here & "\\" & id & ".files") Then
  Set lf = fso.OpenTextFile(here & "\\" & id & ".files", 1, False, -1)
  Do While Not lf.AtEndOfStream
    f = Trim(lf.ReadLine)
    If LCase(fso.GetFileName(f)) = "apad-" & id & ".lnk" And fso.FileExists(f) Then
      Set lnk = sh.CreateShortcut(f)
      If InStr(lnk.Description, "${MARK}=" & id) > 0 Then fso.DeleteFile f, True
    End If
  Loop
  lf.Close
  fso.DeleteFile here & "\\" & id & ".files", True
End If
If fso.FileExists(here & "\\" & id & ".folder") Then fso.DeleteFile here & "\\" & id & ".folder", True
`;

/** A Windows shortcut through the Shell's own COM object; every value travels in the environment. */
function writeLnk(path: string, args: string, description: string) {
  const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:L_PATH); $s.TargetPath = $env:L_TARGET; $s.Arguments = $env:L_ARGS; $s.WorkingDirectory = $env:L_WD; $s.Description = $env:L_DESC; $s.IconLocation = $env:L_ICON; $s.WindowStyle = 7; $s.Save()"],
    20000, { ...process.env, L_PATH: path, L_TARGET: join(process.env.SystemRoot || "C:\\Windows", "System32", "wscript.exe"), L_ARGS: args, L_WD: apadData(), L_DESC: description, L_ICON: join(process.env.SystemRoot || "C:\\Windows", "System32", "shell32.dll") + ",13" });
  if (!r.ok || !existsSync(path)) throw new Error(`could not create the shortcut ${path} (${r.out.split("\n")[0] || "PowerShell failed"})`);
}
function installWin(f: Feature): Rec {
  const at = new Date().toISOString(), id = idOf(), vbs = join(apadData(), "entry.vbs");
  const files = f === "autostart" ? [join(winStartup(), `APAD-${id}.lnk`)] : [join(winPrograms(), `APAD-${id}.lnk`), ...(winDesktop() ? [join(winDesktop()!, `APAD-${id}.lnk`)] : [])];
  writeEntryHelper(id, files);
  writeFileSync(vbs, "\ufeff" + ENTRY_VBS.replace(/\n/g, "\r\n"), { encoding: "utf16le" });
  for (const x of files) {
    mkdirSync(dirname(x), { recursive: true });
    writeLnk(x, `//nologo "${vbs}" ${id} ${f === "autostart" ? "start-d" : "open"}`, `${f === "autostart" ? "Starts the APAD portal when you sign in" : "Opens APAD in your browser"}. ${MARK}=${id}`);
  }
  return { kind: f === "autostart" ? "startup" : undefined, files: [...files, join(apadData(), `${id}.folder`), join(apadData(), `${id}.files`)], at };
}

function writeEntryHelper(id: string, files: string[]) {
  mkdirSync(apadData(), { recursive: true });
  if (!WIN) { const sh = join(apadData(), "entry.sh"); writeFileSync(sh, ENTRY_SH, { mode: 0o755 }); chmodSync(sh, 0o755); }
  writeList(join(apadData(), `${id}.folder`), APAD_DIR + "\n");
  const lf = join(apadData(), `${id}.files`);
  const prev = existsSync(lf) ? readList(lf).split("\n").filter(Boolean) : [];
  writeList(lf, [...new Set([...prev, ...files])].join("\n") + "\n");
}
function validate(path: string) { // QE-11: validate generated files when the tools exist
  if (path.endsWith(".desktop") && Bun.which("desktop-file-validate")) { const r = run(["desktop-file-validate", path]); if (!r.ok) throw new Error(`generated entry did not validate: ${(r.out + r.err).split("\n")[0]}`); }
  if (path.endsWith(".service") && Bun.which("systemd-analyze")) { const r = run(["systemd-analyze", "--user", "verify", path]); if (!r.ok && /Invalid|Failed to parse|Unknown/i.test(r.err)) throw new Error(`generated unit did not validate: ${r.err.split("\n")[0]}`); }
}

function install(f: Feature): Rec {
  if (WIN) return installWin(f);
  const at = new Date().toISOString(), id = idOf(), name = `apad-${id}`, sh = join(apadData(), "entry.sh");
  const label = iniValue(APAD_DIR);
  if (f === "autostart") {
    if (systemdUser()) {
      const dir = join(cfgHome(), "systemd", "user"), unit = `${name}.service`, path = join(dir, unit);
      mkdirSync(dir, { recursive: true });
      writeEntryHelper(id, [path]);
      writeFileSync(path, `# ${MARK} ${id}\n# Written by APAD for ${label.replace(/%/g, "%%")}; remove it from the APAD menu in the portal.\n[Unit]\nDescription=APAD portal\n\n[Service]\nType=simple\nExecStart=/bin/sh ${systemdArg(sh)} ${id} start\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`);
      validate(path);
      run(["systemctl", "--user", "daemon-reload"]);
      const en = run(["systemctl", "--user", "enable", unit]);
      if (!en.ok) { rmSync(path, { force: true }); throw new Error(`could not enable the start-up service (${en.err.split("\n")[0] || "systemctl failed"})`); }
      return { kind: "systemd", files: [path, join(apadData(), `${id}.folder`), join(apadData(), `${id}.files`)], unit, at };
    }
    const dir = join(cfgHome(), "autostart"), path = join(dir, `${name}.desktop`);
    mkdirSync(dir, { recursive: true });
    writeEntryHelper(id, [path]);
    writeFileSync(path, `[Desktop Entry]\nType=Application\nName=APAD (background)\nComment=Starts the APAD portal at login\nExec=/bin/sh ${desktopArg(sh)} ${id} start-d\nTerminal=false\nX-GNOME-Autostart-enabled=true\n${MARK}=${id}\n`);
    validate(path);
    return { kind: "xdg", files: [path, join(apadData(), `${id}.folder`), join(apadData(), `${id}.files`)], at };
  }
  const icon = join(APAD_DIR, "web", "apad.svg");
  const entry = `[Desktop Entry]\nType=Application\nName=APAD\nComment=Opens APAD in your browser\nExec=/bin/sh ${desktopArg(sh)} ${id} open\nIcon=${iniValue(icon)}\nTerminal=false\nCategories=Development;\n${MARK}=${id}\n`;
  const files: string[] = [];
  const apps = join(dataHome(), "applications"); mkdirSync(apps, { recursive: true });
  const a = join(apps, `${name}.desktop`); files.push(a);
  const d = desktopDir(); const p = d ? join(d, `${name}.desktop`) : null; if (p) files.push(p);
  writeEntryHelper(id, files);
  for (const x of files) { writeFileSync(x, entry); chmodSync(x, 0o755); validate(x); }
  if (p) trust(p);
  return { files: [...files, join(apadData(), `${id}.folder`), join(apadData(), `${id}.files`)], at };
}
function trust(p: string) { if (Bun.which("gio")) run(["gio", "set", p, "metadata::trusted", "true"]); } // GNOME runs desktop-folder launchers only when trusted

function plain(e: unknown): Error { // QE-09: no raw EACCES/ENOENT texts in the portal
  const err = e as any;
  if (err?.code === "EACCES" || err?.code === "EPERM") return new Error(`APAD may not write ${err.path ?? "there"} (permission denied) — check the permissions of that folder`);
  if (err?.code === "ENOSPC") return new Error("the disk is full");
  return err instanceof Error ? err : new Error(String(err));
}

export function setFeature(state: string, f: Feature, on: boolean) {
  try {
    let cur = load(state);
    if (cur && cur.machine !== machine()) cur = null; // another machine's record: never acted on (QE-03)
    const rec: Integration = cur ?? { apadDir: APAD_DIR, machine: machine() };
    if (rec.apadDir !== APAD_DIR) { rec.apadDir = APAD_DIR; delete rec.autostart; delete rec.menu; }
    const report: string[] = [];
    remove(rec[f], idOf(), report, !!rec[f === "autostart" ? "menu" : "autostart"]); delete rec[f];
    if (on) rec[f] = install(f);
    save(state, rec);
    if (!on) tidy();
    return { ...status(state), report };
  } catch (e) { throw plain(e); }
}

/** Remove what the previous location (or a broken install) left, and re-install the same features here. */
export function repair(state: string) {
  try {
    const cur = load(state), mineCur = cur && cur.machine === machine() ? cur : null;
    const prev = mineCur && mineCur.apadDir !== APAD_DIR ? mineCur : previous(state);
    const want = { autostart: !!(prev?.autostart || (mineCur?.apadDir === APAD_DIR && mineCur.autostart)), menu: !!(prev?.menu || (mineCur?.apadDir === APAD_DIR && mineCur.menu)) };
    const report: string[] = [];
    if (prev) { remove(prev.autostart, idOf(prev.apadDir), report); remove(prev.menu, idOf(prev.apadDir), report); }
    if (mineCur?.apadDir === APAD_DIR) { remove(mineCur.autostart, idOf(), report); remove(mineCur.menu, idOf(), report); }
    const next: Integration = { apadDir: APAD_DIR, machine: machine() };
    if (want.autostart) next.autostart = install("autostart");
    if (want.menu) next.menu = install("menu");
    save(state, next);
    tidy();
    try { for (const n of readdirSync(state)) if (n.startsWith("foreign-")) rmSync(join(state, n, "integration.json"), { force: true }); } catch {}
    return { ...status(state), report };
  } catch (e) { throw plain(e); }
}

if (import.meta.main) {
  const a = process.argv.slice(2), si = a.indexOf("--state");
  const state = si >= 0 ? a[si + 1] : where().state; // D60
  try {
    const r = a[0] === "autostart" || a[0] === "menu" ? setFeature(state, a[0], a[1] === "on") : a[0] === "repair" ? repair(state) : status(state);
    console.log(JSON.stringify(r, null, 1));
  } catch (e) { console.log(`integrate: FAIL — ${(e as Error).message}`); process.exit(1); }
}
