// The command line of a program of APAD's own that Claude Code starts (the hooks, the status line) or that Claude is told to
// run (report-ask.ts). A file of its own, without APAD's other parts: a hook starts with it before every tool.
const WIN = process.platform === "win32";
export const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** `<bun> '<script>' <args>` read the same way by sh, Git Bash and PowerShell (see usage.ts wrapperCommand); args are
 *  [A-Za-z0-9_-] only. null = the script's path cannot be written that way on Windows. */
export function bunCommand(file: string, args: string[], win = WIN, bun = process.execPath): string | null {
  if (!win) return [shq(bun), shq(file), ...args].join(" ");
  const script = file.replace(/\\/g, "/");
  if (script.includes("'")) return null; // a ' in the folder path: neither shell's quoting covers both
  return [`bun.exe '${script}'`, ...args].join(" ");
}
/** Windows: a hook of APAD's own started by Claude Code itself, with no shell between (`args`, since 2.1.139): where there is
 *  no Git Bash its shell is PowerShell, whose start alone takes about a second, before every command. The whole path of the program:
 *  a bare name could be looked for in the project's folder first; with `/`, since a Git Bash wrapper around Claude Code halves
 *  every `\\` of the settings. Given back as it is where there is nothing to gain. */
export function direct<T extends { command: string }>(hook: T, win = WIN, bun = process.execPath): T & { args?: string[] } {
  const m = win ? /^bun\.exe '([^']+)'((?: [\w-]+)*)$/.exec(hook.command) : null;
  return m ? { ...hook, command: bun.replace(/\\/g, "/"), args: [m[1], ...m[2].split(" ").filter(Boolean)] } : hook;
}
