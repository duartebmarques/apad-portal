// D125 (withdrawn): "Stop Android's questions" filtered the port watcher of the VM's agent service on Android's Linux
// terminal, and had to restart that service for it. The service carries the phone's connections, and a restart can leave
// the phone without the portal in a way no program in here can see or undo. What is left is the cleanup at the server's
// start: the setting of an earlier version ends, its files go. The service is never restarted, reloaded or stopped, here
// or anywhere in APAD: a watcher that runs filtered keeps running until the Terminal is started anew.
import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ANDROID_VM } from "./os";
import { limit, inTestRun, testSwitch } from "./testswitch";

const DIRS = ["/run/apad-port-filter", "/run/systemd/system/linux_vm_manager.service.d"];
export const FILES = [`${DIRS[0]}/stdbuf`, `${DIRS[1]}/apad-port-filter.conf`];

/** Where the cleanup works: this machine, a test's stand-in folder, or nowhere (null: any other machine or test). */
function place(): { root: string; sudo: string } | null {
  if (inTestRun()) { const t = testSwitch("APAD_TEST_PORT_FILTER"); return t ? { root: t, sudo: join(t, "bin", "sudo") } : null; }
  return ANDROID_VM && !process.env.APAD_QUIET_NET ? { root: "", sudo: "/usr/bin/sudo" } : null;
}
const there = (f: string) => { try { return !!lstatSync(f, { throwIfNoEntry: false }); } catch { return false; } };

/** `file`: the setting's record in the state folder. Deleted and never read: whatever it says, nothing is switched. */
export async function endPortFilter(file: string, log: (t: string) => void): Promise<void> {
  const p = place(); if (!p) return;
  if (there(file)) try { rmSync(file); log("apad: the setting \"Stop Android's questions\" no longer exists; it is off now"); }
    catch (e) { log(`apad: the saved setting "Stop Android's questions" could not be deleted (${(e as any)?.code ?? "error"}); it has no effect`); }
  if (!FILES.some((f) => there(p.root + f))) return;
  const root = async (...argv: string[]) => { try { return await Bun.spawn([p.sudo, "-n", ...argv], { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: limit(30000), windowsHide: true }).exited === 0; } catch { return false; } };
  const ok = await root("/usr/bin/rm", "-f", "--", ...FILES.map((f) => p.root + f));
  if (ok) for (const d of DIRS) await root("/usr/bin/rmdir", "--", p.root + d); // only when empty
  log(ok ? "apad: the files of \"Stop Android's questions\" are removed; Android asks about every program again once the Terminal was started anew"
    : "apad: the files of \"Stop Android's questions\" could not be removed; they go by themselves when the Terminal is started anew");
}
