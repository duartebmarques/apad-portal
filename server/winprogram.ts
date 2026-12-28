// Windows: one look at a running program by its number: who started it and when, whose it is, and the environment it was
// given. The system says it at once (well under a millisecond), where a list of all programs through PowerShell takes
// seconds. Used by os.ts peerOf (D123 l) only.
export interface WinProgram {
  /** the number of its starter, which may have ended */ up: number;
  /** its start, as the system counts it */ born: bigint;
  /** does it run under this program's own account? null = Windows does not say */ mine: boolean | null;
  /** its environment, `NAME=value`; null = it cannot be read (a program with more rights) */ env: string[] | null;
}
let look: ((pid: number) => WinProgram | null) | undefined;
/** null = no such program, or it is closed to this one. */
export function winProgram(pid: number): WinProgram | null { return (look ??= calls())(pid); }

function calls(): (pid: number) => WinProgram | null {
  const { dlopen, ptr } = require("bun:ffi") as any;
  const k = dlopen("kernel32.dll", { OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" }, CloseHandle: { args: ["u64"], returns: "i32" }, GetProcessTimes: { args: ["u64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" }, ReadProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" }, GetCurrentProcess: { args: [], returns: "u64" } }).symbols;
  const a = dlopen("advapi32.dll", { OpenProcessToken: { args: ["u64", "u32", "ptr"], returns: "i32" }, GetTokenInformation: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" } }).symbols;
  const n = dlopen("ntdll.dll", { NtQueryInformationProcess: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" } }).symbols;
  const account = (h: bigint): string | null => {
    const t = new BigUint64Array(1); if (!a.OpenProcessToken(h, 8 /* TOKEN_QUERY */, ptr(t))) return null;
    try { const b = Buffer.alloc(256), len = new Uint32Array(1); if (!a.GetTokenInformation(t[0], 1 /* TokenUser */, ptr(b), b.length, ptr(len))) return null;
      return b.subarray(16, len[0]).toString("hex"); // the SID itself, behind its address and attributes
    } finally { k.CloseHandle(t[0]); }
  };
  const memory = (h: bigint, at: bigint, size: number): Buffer | null => { const b = Buffer.alloc(size); return at && k.ReadProcessMemory(h, at, ptr(b), BigInt(size), null) ? b : null; };
  const basic = (h: bigint): Buffer | null => { const b = Buffer.alloc(48); return n.NtQueryInformationProcess(h, 0 /* ProcessBasicInformation */, ptr(b), b.length, null) === 0 ? b : null; };
  /** The block its PEB leads to: the parameters at 0x20, there the environment at 0x80 and its size at 0x3f0 (64-bit Windows). */
  const environment = (pid: number): string[] | null => {
    const h = k.OpenProcess(0x0410 /* QUERY_INFORMATION, VM_READ */, 0, pid); if (!h) return null;
    try {
      const params = memory(h, (basic(h)?.readBigUInt64LE(8) ?? 0n) + 0x20n, 8)?.readBigUInt64LE(0); if (!params) return null;
      const at = memory(h, params + 0x80n, 8)?.readBigUInt64LE(0), size = memory(h, params + 0x3f0n, 8)?.readBigUInt64LE(0); if (!at || !size || size > 4n << 20n) return null;
      return memory(h, at, Number(size))?.toString("utf16le").replace(/\0\0[\s\S]*$/, "").split("\0") ?? null;
    } finally { k.CloseHandle(h); }
  };
  const me = account(k.GetCurrentProcess());
  return (pid) => {
    const h = k.OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, 0, pid); if (!h) return null;
    try {
      const b = basic(h), t = [0, 1, 2, 3].map(() => new BigUint64Array(1)); if (!b || !k.GetProcessTimes(h, ...t.map((x) => ptr(x)))) return null;
      const its = account(h); return { up: Number(b.readBigUInt64LE(40)), born: t[0][0], mine: its && me ? its === me : null, env: environment(pid) };
    } finally { k.CloseHandle(h); }
  };
}
