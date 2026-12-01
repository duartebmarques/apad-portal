# Part of ./apad sticktest (sourced): the double-click launcher (`apad open`, R10) from a path with spaces in a
# bare environment. Every graphical tool is a PATH shim that only records what it would show/open, and
# DISPLAY points at a display that does not exist — nothing can appear on the real screen. No status window (D69:
# a shimmed dialog returns at once, which means "Stop APAD"; its behaviour is launch-test's, APAD_TEST_WINDOW).
# Uses from stick-test.sh: T C H PORT ok bad.
SH="$T/shims"; REC="$T/launch.log"; SRC="$T/bun-release"; mkdir -p "$SH" "$SRC"; : > "$REC"
for t in zenity; do printf '#!/bin/sh\necho "%s $*" >> "%s"\n' "$t" "$REC" > "$SH/$t"; done
# openers: record; fail on request (QE-06 chain); real browsers are shadowed and always "fail" so none can start
printf '#!/bin/sh\necho "xdg-open $*" >> "%s"\n[ -n "$SHIM_XDG_FAIL" ] && exit 1\nexit 0\n' "$REC" > "$SH/xdg-open"
printf '#!/bin/sh\necho "gio $*" >> "%s"\n[ -n "$SHIM_GIO_FAIL" ] && exit 1\nexit 0\n' "$REC" > "$SH/gio"
for t in kioclient5 kioclient firefox chromium chromium-browser google-chrome brave-browser; do printf '#!/bin/sh\necho "%s $*" >> "%s"\nexit 1\n' "$t" "$REC" > "$SH/$t"; done
printf '#!/bin/sh\nif [ -n "$SHIM_NOEXEC" ]; then echo rw,nosuid,nodev,noexec; else exec /usr/bin/findmnt "$@"; fi\n' > "$SH/findmnt"
printf '#!/bin/sh\necho "kdialog $*" >> "%s"\ncase "$*" in *--yesno*) exit ${SHIM_YES:-1};; esac\nexit 0\n' "$REC" > "$SH/kdialog"
printf '#!/bin/sh\n[ -n "$SHIM_NONOTIFY" ] && exit 1\necho "notify $*" >> "%s"\n' "$REC" > "$SH/notify-send"
# curl shim: serves the "release" from $SRC (by file name), records the URL
printf '#!/bin/sh\nout=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done\necho "curl $url" >> "%s"\ncp "%s/$(basename "$url")" "$out" 2>/dev/null\n' "$REC" "$SRC" > "$SH/curl"
chmod +x "$SH"/*
L=(env -i APAD_HUD_AUTO=off APAD_RUNTIME_KEEP=off APAD_NO_STATUS_WINDOW=1 HOME="$H" PATH="$SH:/usr/bin:/bin" LANG=C.UTF-8 DISPLAY=:99)
opened() { grep -c "^xdg-open http://127.0.0.1:${1:-[0-9]*}/?token=" "$REC"; }
waitfor() { for _ in $(seq 60); do eval "$1" && return 0; sleep 0.1; done; return 1; }

# 1-2: with the vendored Bun — start + open the browser on the login URL; again = just open
"${L[@]}" bash "$C/apad" open
waitfor '[ "$(opened "$PORT")" -ge 1 ]' && ok "launcher: starts APAD and opens the browser on the login URL" || bad "launcher: start + open" "$(tail -3 "$REC")"
pid1="$(cat "$C/PERSONAL/state/apad.pid" 2>/dev/null)"
"${L[@]}" bash "$C/apad" open
waitfor '[ "$(opened "$PORT")" -ge 2 ]' && [ "$(cat "$C/PERSONAL/state/apad.pid")" = "$pid1" ] && ok "launcher: already running → only opens the browser" || bad "launcher: already running"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1
# 3: invalid config → safe mode, portal opened (the repair path is in the portal)
cp "$C/PERSONAL/APAD.config.md" "$T/cfg.bak"; printf -- '- bind: notanip\n' >> "$C/PERSONAL/APAD.config.md"
"${L[@]}" bash "$C/apad" open
waitfor '[ "$(opened "$PORT")" -ge 3 ]' && curl_info="$("$C/runtime/bun" -e "const t=require('fs').readFileSync('$C/PERSONAL/state/token','utf8').trim();const r=await fetch('http://127.0.0.1:$PORT/api/info',{headers:{authorization:'Bearer '+t}});console.log((await r.json()).safe)")" && [ "$curl_info" = true ] \
  && ok "launcher: invalid config → safe mode, portal opened" || bad "launcher: invalid config → safe mode" "${curl_info:-no server}"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1; cp "$T/cfg.bak" "$C/PERSONAL/APAD.config.md"
# 8: APAD's port taken by another program → a free port this time, and a notification
"$C/runtime/bun" -e "Bun.listen({hostname:'127.0.0.1',port:$PORT,socket:{data(){}}}); setTimeout(()=>{},8000)" & blocker=$!
sleep 0.3
"${L[@]}" bash "$C/apad" open
waitfor 'grep -q "different one" "$REC"' && [ "$(grep -c '^xdg-open http://127.0.0.1:' "$REC")" -ge 4 ] && ! grep -q "^xdg-open http://127.0.0.1:$PORT/?token=.*" <(tail -1 "$REC") \
  && ok "launcher: port taken → starts on a free port and says so" || bad "launcher: port taken" "$(tail -2 "$REC")"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1; kill "$blocker" 2>/dev/null

# 4-7: a copy with NO Bun anywhere
C3="$T/no bun copy/APAD"; mkdir -p "$(dirname "$C3")"; cp -a "$C" "$C3"; rm -rf "$C3/runtime" "$C3/PERSONAL/state" "$C3/PERSONAL/launch"
case "$(uname -m)" in aarch64|arm64) asset=bun-linux-aarch64 ;; *) asset=bun-linux-x64; grep -qw avx2 /proc/cpuinfo || asset=bun-linux-x64-baseline ;; esac # the name tools/open.sh asks for on this machine
mkdir -p "$T/zipsrc/$asset"; cp "$C/runtime/bun" "$T/zipsrc/$asset/bun"
(cd "$T/zipsrc" && python3 -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_STORED); z.write(sys.argv[2]); z.close()' "$SRC/$asset.zip" "$asset/bun")
echo "0000000000000000000000000000000000000000000000000000000000000000  $asset.zip" > "$SRC/SHASUMS256.txt"
: > "$REC"; SHIM_YES=1 "${L[@]}" SHIM_YES=1 bash "$C3/apad" open
grep -qi "kdialog .*--yesno .*download" "$REC" && grep -q "kdialog .*--error .*cannot start without Bun" "$REC" && [ ! -e "$C3/PERSONAL/state/apad.pid" ] \
  && ok "no Bun: asks graphically; \"no\" → graphical explanation, nothing started" || bad "no Bun: declined" "$(cat "$REC")"
# D60: before Bun runs, the launcher writes nothing but PERSONAL/launch
before="$(cd "$C3" && find . ! -path './PERSONAL/launch*' | sort)"
: > "$REC"; "${L[@]}" bash "$C3/apad" open
[ "$(cd "$C3" && find . ! -path './PERSONAL/launch*' | sort)" = "$before" ] && [ -d "$C3/PERSONAL/launch" ] && ok "launcher writes only PERSONAL/launch before Bun (bash)" || bad "launcher writes only PERSONAL/launch before Bun" "$(cd "$C3" && find . ! -path './PERSONAL/launch*' | sort | diff - <(printf '%s\n' "$before") | head -5)"
: > "$REC"; "${L[@]}" SHIM_YES=0 bash "$C3/apad" open
grep -q "kdialog .*--error .*did not match its published checksum" "$REC" && [ ! -e "$C3/runtime/bun" ] && ok "no Bun: checksum mismatch → rejected, nothing installed" || bad "no Bun: checksum" "$(cat "$REC")"
echo "$(sha256sum "$SRC/$asset.zip" | cut -d' ' -f1)  $asset.zip" > "$SRC/SHASUMS256.txt"
sed -i "s/^- port: .*/- port: $P2/" "$C3/PERSONAL/APAD.config.md" 2>/dev/null
: > "$REC"; "${L[@]}" SHIM_YES=0 bash "$C3/apad" open
waitfor '[ "$(opened)" -ge 1 ]' && [ -x "$C3/runtime/bun" ] && grep -q "^curl https://github.com/oven-sh/bun/releases/download/bun-v$(cat "$C3/server/bun.version")/$asset.zip" "$REC" \
  && ok "no Bun: \"yes\" → the official release this APAD names (D79) downloaded over https, checksum verified, APAD started + opened" || bad "no Bun: download" "$(cat "$REC")"
"${L[@]}" bash "$C3/apad" stop >/dev/null 2>&1
rm -rf "$C3/runtime"; : > "$REC"
env -i APAD_HUD_AUTO=off HOME="$H" PATH="$SH:/usr/bin:/bin" LANG=C.UTF-8 SHIM_NONOTIFY=1 bash "$C3/apad" open
page="$C3/PERSONAL/launch/launch-message.html" # D60: the launcher writes only PERSONAL/launch before Bun runs
grep -q "^xdg-open $page" "$REC" && grep -q "Double-click APAD again within 10 minutes" "$page" && [ -f "$C3/PERSONAL/launch/bun-offer" ] && ok "no dialog tool and no notifications → message page opened in the browser, offer recorded" || bad "HTML fallback" "$(cat "$REC")"
# QE-02: the next double-click within the window IS the consent → download, start, open
: > "$REC"; env -i APAD_HUD_AUTO=off HOME="$H" PATH="$SH:/usr/bin:/bin" LANG=C.UTF-8 SHIM_NONOTIFY=1 bash "$C3/apad" open
waitfor '[ "$(opened)" -ge 1 ]' && [ -x "$C3/runtime/bun" ] && [ ! -f "$C3/PERSONAL/launch/bun-offer" ] && ok "no dialog tool: second double-click downloads Bun and opens APAD (QE-02)" || bad "QE-02 second double-click" "$(cat "$REC")"
"${L[@]}" bash "$C3/apad" stop >/dev/null 2>&1

# QE-07: a drive that cannot run programs → said up front, no download offered
rm -rf "$C3/runtime"; : > "$REC"; "${L[@]}" SHIM_NOEXEC=1 bash "$C3/apad" open
grep -q "kdialog .*--error .*Programs cannot run from the drive" "$REC" && ! grep -q -- "--yesno" "$REC" && ok "noexec drive: explained up front, no download offered (QE-07)" || bad "QE-07" "$(cat "$REC")"

# D78a: a hand copy that came through Windows (a zip, a FAT stick: no permission bit on any file) starts on its own
# runtime, and the launcher makes the folder's start files runnable again
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1
mkdir -p "$C3/runtime"; cp "$C/runtime/bun" "$C3/runtime/bun"; chmod a-x "$C3/runtime/bun" "$C3/apad" "$C3/Start APAD" "$C3/APAD.desktop"
: > "$REC"; "${L[@]}" bash "$C3/apad" open
waitfor '[ "$(opened)" -ge 1 ]' && [ -x "$C3/runtime/bun" ] && [ -x "$C3/apad" ] && [ -x "$C3/Start APAD" ] && [ -x "$C3/APAD.desktop" ] && ! grep -q -- "--yesno" "$REC" \
  && ok "no permission bits (a copy that came through Windows): starts on its own runtime, start files runnable again (D78a)" || bad "D78a no bits" "$(cat "$REC"; ls -l "$C3" "$C3/runtime")"
"${L[@]}" bash "$C3/apad" stop >/dev/null 2>&1
# … and where the bit cannot be set (run straight from a FAT drive): said plainly, no download offered
chmod a-x "$C3/runtime/bun"; mkdir -p "$T/nochmod"; printf '#!/bin/sh\nexit 1\n' > "$T/nochmod/chmod"; /usr/bin/chmod +x "$T/nochmod/chmod"
: > "$REC"; "${L[@]}" PATH="$T/nochmod:$SH:/usr/bin:/bin" bash "$C3/apad" open
grep -q "kdialog .*--error .*cannot be run where this folder is" "$REC" && ! grep -q -- "--yesno" "$REC" && [ "$(opened)" = 0 ] && ok "runtime present but cannot be made runnable: explained, no download offered (D78a)" || bad "D78a stuck" "$(cat "$REC")"
chmod +x "$C3/runtime/bun"

# QE-06: opener chain — xdg-open fails → gio open; everything fails → a dialog with the link
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1
: > "$REC"; "${L[@]}" SHIM_XDG_FAIL=1 bash "$C/apad" open
waitfor 'grep -q "^gio open http://127.0.0.1:" "$REC"' && ok "browser opener chain: xdg-open fails → gio open used (QE-06)" || bad "QE-06 chain" "$(cat "$REC")"
: > "$REC"; "${L[@]}" SHIM_XDG_FAIL=1 SHIM_GIO_FAIL=1 bash "$C/apad" open
grep -q "kdialog .*--msgbox .*could not open your browser.*http://127.0.0.1:.*token=" "$REC" && grep -q "^firefox " "$REC" && ok "no opener works → dialog shows the login link (QE-06)" || bad "QE-06 none" "$(cat "$REC")"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1

# QE-15: three simultaneous double-clicks → one server, one tab
: > "$REC"
for i in 1 2 3; do "${L[@]}" bash "$C/apad" open & done; wait
sleep 0.5
[ "$(opened)" = 1 ] && [ "$(pgrep -fc "$C/server/main.ts")" = 1 ] && ok "three simultaneous double-clicks → one server, one tab (QE-15)" || bad "QE-15" "tabs=$(opened) servers=$(pgrep -fc "$C/server/main.ts")"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1

# QE-01: the folder's icon via a symlink works; a plain copy elsewhere says so — or uses this machine's APAD entry
mkdir -p "$T/desk"; ln -sf "$C/APAD.desktop" "$T/desk/link.desktop"; cp "$C/APAD.desktop" "$T/desk/copy.desktop"
script="$(python3 -c '
import sys
v=[l for l in open(sys.argv[1]) if l.startswith("Exec=")][0][5:].rstrip("\n").replace("\\\\","\0").replace("\0","\\")
a=[];c="";q=False;i=0
while i<len(v):
  x=v[i]
  if q:
    if x=="\\" and i+1<len(v) and v[i+1] in "\"`$\\": c+=v[i+1]; i+=2; continue
    if x=="\"": q=False
    else: c+=x
  else:
    if x=="\"": q=True
    elif x==" ":
      a.append(c); c=""
    else: c+=x
  i+=1
a.append(c); print(a[2].replace("%%","%"))' "$C/APAD.desktop")"
: > "$REC"; "${L[@]}" sh -c "$script" sh "$T/desk/link.desktop"
waitfor '[ "$(opened)" -ge 1 ]' && ok "icon via a symlink outside the folder starts APAD (QE-01)" || bad "QE-01 symlink" "$(cat "$REC")"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1
: > "$REC"; "${L[@]}" sh -c "$script" sh "$T/desk/copy.desktop"
grep -q "only works inside the APAD folder" "$REC" && ok "a plain copy of the icon elsewhere says so graphically (QE-01)" || bad "QE-01 copy" "$(cat "$REC")"
mkdir -p "$H/.local/share/apad"; echo "$C" > "$H/.local/share/apad/0000test.folder"
: > "$REC"; "${L[@]}" sh -c "$script" sh "$T/desk/copy.desktop"
waitfor '[ "$(opened)" -ge 1 ]' && ok "a plain copy of the icon uses this machine's APAD entry when there is one (QE-01)" || bad "QE-01 copy+entry" "$(cat "$REC")"
"${L[@]}" bash "$C/apad" stop >/dev/null 2>&1; rm -rf "$H/.local/share/apad"
