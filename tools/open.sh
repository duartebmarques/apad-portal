# APAD double-click on Linux when Bun is not there yet (R10) — sourced by `apad open`; needs only bash + coreutils.
# Asks, downloads the official Bun release into runtime/ (https + published SHA-256), with graphical feedback.
# Everything after that (start, safe mode, port fallback, browser) is server/cli.ts `open`.
# Expects: APAD_DIR, PERSONAL, STATE (= PERSONAL/launch, D60: the launcher writes nowhere else before Bun runs).

gui() { # gui <info|error|question> <title> <text> → for question: exit status 0 = yes
  local kind="$1" title="$2" text="$3"
  echo "apad: $title — $text" >&2
  if [ -n "${APAD_TEST_NO_OPEN:-}" ]; then # QJ-14 test switch: nothing opens on the desktop; the line above is the record
    echo "apad: APAD_TEST_NO_OPEN — would open a $kind window: $title" >&2; [ "$kind" = question ] && { [ "${APAD_GUI_ANSWER:-}" = yes ]; return; }; return 0
  fi
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || [ -n "${APAD_GUI_FORCE:-}" ]; then
    if command -v kdialog >/dev/null 2>&1; then
      case "$kind" in question) kdialog --title "$title" --yesno "$text"; return;; error) kdialog --title "$title" --error "$text"; return 0;; *) kdialog --title "$title" --msgbox "$text"; return 0;; esac
    elif command -v zenity >/dev/null 2>&1; then
      case "$kind" in question) zenity --question --title="$title" --text="$text"; return;; error) zenity --error --title="$title" --text="$text"; return 0;; *) zenity --info --title="$title" --text="$text"; return 0;; esac
    fi
  fi
  [ "$kind" = question ] && return 1 # no way to ask: treat as "no", and say what to do instead
  if command -v notify-send >/dev/null 2>&1; then notify-send -a APAD "$title" "$text" 2>/dev/null && return 0; fi
  prepare_launch
  local page="${STATE}/launch-message.html"
  [ -w "$STATE" ] || page="${TMPDIR:-/tmp}/apad-launch-message.html"
  printf '<!doctype html><meta charset="utf-8"><title>APAD</title><body style="font:14px/20px system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;background:#0a0c09;color:#f2f5ec;color-scheme:dark"><h1>%s</h1><p>%s</p></body>\n' \
    "$(printf '%s' "$title" | sed 's/&/\&amp;/g;s/</\&lt;/g')" "$(printf '%s' "$text" | sed 's/&/\&amp;/g;s/</\&lt;/g;s/$/<br>/')" > "$page"
  for c in "xdg-open" "gio open" "kioclient5 exec" "kioclient exec"; do
    command -v "${c%% *}" >/dev/null 2>&1 || continue
    timeout 20 $c "$page" >/dev/null 2>&1 && return 0
  done
}

# QF-01: a FILE named PERSONAL (or PERSONAL/launch) is set aside, never deleted; both folders private (700)
prepare_launch() {
  local d
  for d in "$PERSONAL" "$STATE"; do
    [ -e "$d" ] && [ ! -d "$d" ] && mv "$d" "$d.not-a-folder-$(date +%y%m%d-%H%M%S)" 2>/dev/null
    [ -d "$d" ] || mkdir -m 700 "$d" 2>/dev/null
  done
}
# QE-07: a drive mounted without permission to run programs
noexec_here() { local o; o="$(findmnt -no OPTIONS --target "$APAD_DIR" 2>/dev/null)"; [[ ",$o," == *",noexec,"* ]]; }
# QE-02: with no way to ask, "double-click again" IS the consent — remembered for 10 minutes
bun_offer_fresh() { local f="$STATE/bun-offer"; [ -f "$f" ] && [ $(( $(date +%s) - $(stat -c %Y "$f" 2>/dev/null || echo 0) )) -lt 600 ]; }
can_ask() { [ -n "${APAD_TEST_NO_OPEN:-}" ] && return 0; { [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || [ -n "${APAD_GUI_FORCE:-}" ]; } && { command -v kdialog >/dev/null 2>&1 || command -v zenity >/dev/null 2>&1; }; }

bun_asset() {
  case "$(uname -m)" in
    x86_64) grep -qw avx2 /proc/cpuinfo 2>/dev/null && echo bun-linux-x64 || echo bun-linux-x64-baseline ;;
    aarch64|arm64) echo bun-linux-aarch64 ;;
    *) return 1 ;;
  esac
}

# QF-02: the real download size (Bun 1.4.x: ~52 MB zip)
BUN_SIZE="about 50 MB"
fetch_bun() {
  local asset base tmp want got
  asset="$(bun_asset)" || { gui error "APAD needs Bun" "This computer ($(uname -m)) is not supported by the automatic download. Copy a Bun binary into the runtime folder of APAD."; return 1; }
  # D79: the Bun version this APAD was tested with (server/bun.version); the latest only when that file is unreadable
  local pin; pin="$(tr -d ' \r\n' < "$APAD_DIR/server/bun.version" 2>/dev/null)"
  case "$pin" in [0-9]*.[0-9]*.[0-9]*) base="https://github.com/oven-sh/bun/releases/download/bun-v$pin";; *) base="https://github.com/oven-sh/bun/releases/latest/download";; esac
  if [ "${APAD_TEST:-}" = 1 ] && [ -n "${APAD_BUN_BASE_URL:-}" ]; then base="$APAD_BUN_BASE_URL"; fi # a test run only (server/testswitch.ts)
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/apad-bun-XXXXXX")" || return 1
  if [ -n "${APAD_TEST_NO_OPEN:-}" ]; then echo "apad: APAD_TEST_NO_OPEN — would open a notification: Downloading Bun ($BUN_SIZE)…" >&2
  elif command -v notify-send >/dev/null 2>&1 && notify-send -a APAD "APAD" "Downloading Bun ($BUN_SIZE)…" 2>/dev/null; then :; elif ! can_ask; then gui info "APAD" "Downloading Bun ($BUN_SIZE)… APAD opens by itself when it is ready."; fi
  if ! curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/$asset.zip" "$base/$asset.zip" || ! curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt"; then
    rm -rf "$tmp"; gui error "Download failed" "Bun could not be downloaded (no internet connection?). Try again later, or copy a Bun binary into the runtime folder of APAD."; return 1
  fi
  want="$(grep " $asset.zip\$" "$tmp/SHASUMS256.txt" | awk '{print $1}')"
  got="$(sha256sum "$tmp/$asset.zip" | awk '{print $1}')"
  if [ -z "$want" ] || [ "$want" != "$got" ]; then rm -rf "$tmp"; gui error "Download rejected" "The downloaded Bun did not match its published checksum, so it was not used."; return 1; fi
  if command -v unzip >/dev/null 2>&1; then unzip -q -o "$tmp/$asset.zip" -d "$tmp/x"
  else python3 -c 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/$asset.zip" "$tmp/x"; fi
  mkdir -p "$APAD_DIR/runtime" && install -m 755 "$tmp/x/$asset/bun" "$APAD_DIR/runtime/bun.tmp" && mv -f "$APAD_DIR/runtime/bun.tmp" "$APAD_DIR/runtime/bun"
  local ok=$?; rm -rf "$tmp"
  [ $ok -eq 0 ] && "$APAD_DIR/runtime/bun" --version >/dev/null 2>&1 || { gui error "APAD needs Bun" "Bun was downloaded but does not run here (is the APAD folder on a drive that does not allow programs?)."; return 1; }
  return 0
}

# D78a: the folder carries its runtime, but it cannot be made runnable here (a FAT drive, a read-only folder)
bun_stuck() { [ -f "$APAD_DIR/runtime/bun" ] && [ ! -x "$APAD_DIR/runtime/bun" ]; }
bun_bootstrap() {
  if bun_stuck; then
    gui error "APAD cannot run from here" "APAD's own files cannot be run where this folder is (the drive does not allow programs to run, or the folder cannot be changed). Copy the APAD folder onto this computer, for example into your home folder, and double-click APAD there."; return 1
  fi
  if noexec_here; then
    gui error "APAD cannot run from here" "Programs cannot run from the drive this APAD folder is on (it is mounted without permission to run programs). Copy the APAD folder onto this computer, for example into your home folder, and double-click APAD there."; return 1
  fi
  prepare_launch
  # QE-15: one launcher at a time
  exec 9>>"$STATE/bun.lock" 2>/dev/null && { flock -n 9 || { flock -w 120 9; [ -x "$APAD_DIR/runtime/bun" ]; return; }; }
  local yes=1
  if can_ask; then gui question "APAD needs Bun" "APAD runs on Bun, which is not on this computer yet. Download the official Bun release ($BUN_SIZE) into the APAD folder now?" && yes=0
  elif bun_offer_fresh; then yes=0; rm -f "$STATE/bun-offer"
  fi
  if [ $yes = 0 ]; then fetch_bun; local r=$?; exec 9>&-; return $r; fi
  exec 9>&-
  if can_ask; then
    gui error "APAD needs Bun" "APAD cannot start without Bun. Double-click APAD again to download it, or copy a Bun binary into the runtime folder of APAD."
  else
    touch "$STATE/bun-offer" 2>/dev/null
    gui error "APAD needs Bun" "APAD runs on Bun, which is not on this computer yet. Double-click APAD again within 10 minutes to download the official Bun release ($BUN_SIZE) into the APAD folder."
  fi
  return 1
}
