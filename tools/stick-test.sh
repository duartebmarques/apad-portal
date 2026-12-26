#!/usr/bin/env bash
# ./apad sticktest [--keep] — "run from a USB stick" check (R4).
# Copies this folder with the portal's Make a copy… code (program only + playbook; D60: never personal files, .git or
# runtime) to a temp path WITH SPACES,
# vendors the Bun runtime into the copy, then runs the copy under `env -i` with a different HOME and
# PATH=/usr/bin:/bin (no ~/.bun, no ~/.local/bin): doctor must report the vendored bun and a plain
# "claude not found"; the portal must start, serve the UI + API, and a session launch must fail with a
# plain "command not found" — also with an old Claude Code copy in runtime/ (D77: never used, Health names it).
# One verdict line; exit 1 on failure; leaves no process behind (stops the copy's server).
set -u
SRC="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
KEEP=0
for a in "$@"; do case "$a" in --keep) KEEP=1;; -h|--help) sed -n '2,/^set -u/{/^#/s/^# \{0,1\}//p}' "${BASH_SOURCE[0]}"; exit 0;; esac; done
T="$(mktemp -d "${TMPDIR:-/tmp}/apad stick XXXXXX")"
C="$T/my stick/APAD copy"; H="$T/other home"
mkdir -p "$C" "$H/Projects/demo"
fails=(); pass=0
ok()   { pass=$((pass+1)); [ -z "${V:-}" ] || echo "ok   $1" >&2; return 0; }
bad()  { fails+=("$1${2:+ ($2)}"); echo "FAIL $1${2:+ — $2}" >&2; }
cleanup() {
  [ -f "$C/PERSONAL/state/apad.pid" ] && env -i APAD_HUD_AUTO=off APAD_NO_FETCH=1 HOME="$H" PATH=/usr/bin:/bin bash "$C/apad" stop >/dev/null 2>&1
  PB_TS="$SRC/server/playbook.ts" ROOT_T="$T" "$BUN_HOST" -e "(await import(process.env.PB_TS)).removePendingRunDirs(process.env.ROOT_T)" >/dev/null 2>&1 # sync runs left pending
  [ "$KEEP" = 1 ] || rm -rf "$T"
}
trap cleanup EXIT

BUN_HOST="${APAD_BUN:-$(command -v bun || echo "$HOME/.bun/bin/bun")}"
# D60: the copy is made by the portal's own "Make a copy…" code (program only + the playbook), leak-checked
cp_out="$("$BUN_HOST" "$SRC/server/copy.ts" "$C" --playbook 2>&1)"
grep -q '"ok":true' <<<"$cp_out" && [ -f "$C/program-manifest.json" ] && [ ! -e "$C/PERSONAL" ] && ok "copy made by Make a copy… (program only, manifest, leak-checked)" || bad "copy" "${cp_out:0:200}"
[ -x "$C/agentic-pipeline-playbook/bin/new-project" ] && ok "playbook travels with the copy" || bad "playbook travels with the copy" "missing in source? git submodule update --init"
bash "$C/apad" vendor-runtime >"$T/vendor.log" 2>&1 && [ -x "$C/runtime/bun" ] \
  && ok "vendor-runtime" || bad "vendor-runtime" "$(tail -1 "$T/vendor.log")"
PORT="$("$C/runtime/bun" -e 'const s=Bun.listen({hostname:"127.0.0.1",port:0,socket:{data(){}}});console.log(s.port);s.stop(true)')"
mkdir -p "$C/PERSONAL"; printf '## Portal\n- port: %s\n## Projects\n- root: ~/Projects\n' "$PORT" > "$C/PERSONAL/APAD.config.md" # D60: settings live in PERSONAL/
E=(env -i APAD_HUD_AUTO=off APAD_NO_FETCH=1 HOME="$H" PATH=/usr/bin:/bin LANG=C.UTF-8)

# D77: an old folder's Claude Code copy in runtime/ is never used
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' > "$C/runtime/claude"; chmod 755 "$C/runtime/claude"
doc="$("${E[@]}" bash "$C/apad" doctor 2>&1)"
grep -q "this folder's own: runtime/bun" <<<"$doc" && ok "doctor: runs on the vendored bun" || bad "doctor: runs on the vendored bun" "$(head -1 <<<"$doc")"
grep -q "^FAIL claude .*not installed" <<<"$doc" && ok "doctor: missing claude = plain message (an old runtime/claude is ignored)" || bad "doctor: missing claude = plain message" "$(grep claude <<<"$doc" | head -1)"
grep -q "^warn old claude .*no longer uses" <<<"$doc" && ok "doctor: names the old Claude Code copy (Check APAD offers Remove it)" || bad "doctor: old Claude Code copy" "$(grep -i 'old claude' <<<"$doc" | head -1)"
out="$("${E[@]}" bash "$C/apad" start -d 2>&1)"
grep -q "started in background" <<<"$out" && ok "portal starts from the copy" || bad "portal starts from the copy" "${out%%\?token=*}"
pid="$(cat "$C/PERSONAL/state/apad.pid" 2>/dev/null)"
[ -n "$pid" ] && tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "my stick/APAD copy/runtime/bun" && ok "server process = vendored runtime/bun" || bad "server process = vendored runtime/bun"
TOK="$(cat "$C/PERSONAL/state/token" 2>/dev/null)"
code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/")"
[ "$code" = 200 ] && ok "UI served" || bad "UI served" "$code"
api="$(curl -s -H "Authorization: Bearer $TOK" "http://127.0.0.1:$PORT/api/projects")"
grep -q '"name":"demo"' <<<"$api" && ok "API with the copy's own token + HOME projects" || bad "API" "${api:0:120}"
if true; then
  r="$(curl -s -H "Authorization: Bearer $TOK" -H 'content-type: application/json' -d "{\"path\":\"$H/Projects/demo\"}" "http://127.0.0.1:$PORT/api/sessions")"
  grep -q 'command not found' <<<"$r" && ! grep -q "$T" <<<"$r" && ok "session without claude = plain error" || bad "session without claude = plain error" "${r:0:160}"
fi
"${E[@]}" bash "$C/apad" stop >/dev/null 2>&1
rm -f "$C/runtime/claude"
[ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null && ok "stopped, nothing left" || bad "stopped, nothing left"
# helper + sync pre-allow rules / commands with spaces in the APAD path (fake claude records argv + cwd)
while IFS= read -r l; do
  case "$l" in "ok   "*) ok "${l#ok   }";; "FAIL "*) bad "${l#FAIL }";; esac
done < <("$C/runtime/bun" "$C/tools/stick-spaces.ts" "$C" "$H" "$PORT" 2>&1)

# QC-08: a copy made while the source runs (PERSONAL/ included) never claims the source's server or token
"${E[@]}" bash "$C/apad" start -d >/dev/null 2>&1
C2="$T/second copy/APAD"; mkdir -p "$(dirname "$C2")"; cp -a "$C" "$C2"
P2="$("$C/runtime/bun" -e 'const s=Bun.listen({hostname:"127.0.0.1",port:0,socket:{data(){}}});console.log(s.port);s.stop(true)')"
sed -i "s/^- port: .*/- port: $P2/" "$C2/PERSONAL/APAD.config.md"
"${E[@]}" bash "$C2/apad" status >/dev/null 2>&1; st2=$?
[ "$st2" = 3 ] && ok "copy made while running: status says not running (pid belongs to the source)" || bad "copy made while running: status" "exit $st2"
out2="$("${E[@]}" bash "$C2/apad" start -d 2>&1)"
grep -q "started in background" <<<"$out2" && [ "$(cat "$C2/PERSONAL/state/token")" != "$(cat "$C/PERSONAL/state/token")" ] && ls -d "$C2/PERSONAL/state/foreign-"* >/dev/null 2>&1 \
  && ok "copy starts its own server with a fresh token; copied state archived" || bad "copy starts its own server" "${out2%%\?token=*}"
"${E[@]}" bash "$C2/apad" stop >/dev/null 2>&1; "${E[@]}" bash "$C/apad" stop >/dev/null 2>&1

# D60: the TypeScript sticktest (what the portal task runs on Windows) passes here too
"$BUN_HOST" "$SRC/tools/stick-test.ts" >"$T/stick-ts.log" 2>&1 && ok "TypeScript sticktest (the portal task on Windows) passes" || bad "TypeScript sticktest" "$(tail -3 "$T/stick-ts.log")"

# R10: the double-click launcher (apad open) — shims only, nothing reaches the real desktop
. "$SRC/tools/stick-launch.sh"

n=$((pass + ${#fails[@]}))
if [ ${#fails[@]} -gt 0 ]; then echo "apad sticktest: FAIL — $pass/$n passed; failed: ${fails[*]}"; exit 1; fi
echo "apad sticktest: PASS — $n/$n checks ($(du -sh "$C" | cut -f1) copy incl. runtime, Linux $(uname -m))"
