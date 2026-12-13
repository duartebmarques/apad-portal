// D123: the frames of a stack text, as a fault record carries them (`<file>:<function>`). No imports: the hook programs
// (server/hookfault.ts) use it on every run, server/faults.ts for every fault it records.
const ENGINE = /^(native|node:|bun:|internal[:/]|\[native code\]|<anonymous>$|$)/;
/** `<file>:<function>` frames of a stack text (V8/JavaScriptCore `at fn (file:l:c)` / `at file:l:c`, Firefox and
 *  Safari `fn@file:l:c`, Python `File "file", line n, in fn`); the engine's own frames are left out. */
export function framesOf(stack: string): string[] {
  const out: string[] = [];
  for (const l of String(stack ?? "").split(/\r?\n/)) {
    let file = "", fn = "";
    const js = l.match(/^\s*at (?:async )?(?:(.+?) \()?(.+?)(?::\d+)?(?::\d+)\)?\s*$/);
    const py = l.match(/^\s*File "(.+)", line \d+, in (\S+)\s*$/);
    const ff = js || py ? null : l.match(/^\s*([^@\s]*)@(.+?):\d+:\d+\s*$/);
    if (js) { file = js[2]; fn = js[1] ?? ""; } else if (py) { file = py[1]; fn = py[2]; } else if (ff) { file = ff[2]; fn = ff[1]; } else continue;
    fn = fn.replace(/^(new |async )/, "").replace(/ \[as \w+\]$/, "").split(".").pop() ?? "";
    if (ENGINE.test(file)) continue;
    out.push(`${file}:${fn || "<anonymous>"}`);
    if (out.length >= 32) break;
  }
  return out;
}
