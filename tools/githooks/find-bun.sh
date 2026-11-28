# sourced by the git hooks: sets BUN or explains why the hook refuses (fails closed). Git for Windows runs
# hooks in its own sh, where the system marks itself with OS=Windows_NT.
[ "${OS:-}" = Windows_NT ] && win=1 || win=""
apad_dir="$(cd "$here/../.." && pwd)"
if [ -n "${APAD_HOOK_BUN:-}" ]; then BUN="$APAD_HOOK_BUN"; [ -x "$BUN" ] || [ -f "$BUN" ] || BUN=""
elif [ -x "$apad_dir/runtime/bun" ] && [ ! -d "$apad_dir/runtime/bun" ] && [ -z "$win" ]; then BUN="$apad_dir/runtime/bun"
elif [ -f "$apad_dir/runtime/bun.exe" ] && [ -n "$win" ]; then BUN="$apad_dir/runtime/bun.exe"
elif command -v bun >/dev/null 2>&1; then BUN="$(command -v bun)"
elif [ -x "$HOME/.bun/bin/bun" ]; then BUN="$HOME/.bun/bin/bun"
elif [ -f "$HOME/.bun/bin/bun.exe" ]; then BUN="$HOME/.bun/bin/bun.exe"
else BUN=""; fi
if [ -z "$BUN" ]; then echo "APAD leak check: Bun was not found, so this cannot be checked — refused (APAD's git hooks fail closed)." >&2; return 1; fi
