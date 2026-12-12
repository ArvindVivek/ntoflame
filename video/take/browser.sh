# Browser for the take: one Chromium window (no address bar, no tabs, no automation banner) on the take's X
# display, used by a real pointer and keyboard (xdotool). Sourced by demo.sh after lib.sh.
#
#   br_start                  before recording: start Chromium on a blank page behind the terminal
#   br_open FILE [MARK]       load FILE (in TAKE_WORK) out of sight, then raise the window and give it the keyboard;
#                             MARK is logged at the frame the window comes up
#   br_rect JS                box [x y w h] in take pixels of the element the JS expression returns
#   br_glide X Y [SECONDS]    move the pointer there along an eased path, logging "move" events ~30 a second
#   br_click                  press and release the left button, logging a "click" event
#   br_key KEY / br_type TEXT keys into the page (xdotool names: Escape, Return)
#   br_close                  raise the terminal over the window again and give the keyboard back to it
#   br_behind                 raise the terminal and prove from a grabbed frame that it is on top
#
# DevTools (cdp.mjs) is used only to load pages and read element positions; every hover, click and key in
# the take comes from the X pointer and keyboard, as a person's would.
#
# Keyboard focus: on a bare X server (no window manager) Chromium gives the page keyboard focus only after
# a click inside it, so the take clicks the search field rather than pressing / to reach it.
: "${BR_CHROME:=$HOME/.cache/ms-playwright/chromium-1148/chrome-linux/chrome}"
: "${BR_SCALE:=2.4}"         # device pixel ratio: 2880 px wide is 1200 CSS px, the SVG's own default width
: "${BR_PORT:=9333}"
BR_PID=""; BR_WID=""; BR_X=0; BR_Y=0
_br_cdp() { node "$TAKE_LIB_DIR/cdp.mjs" "$BR_PORT" "$@"; }

br_start() {
  [ -x "$BR_CHROME" ] || take_die "no Chromium at $BR_CHROME (npx playwright install chromium)"
  local prof="$TAKE_TMP/chrome"
  local w h
  w=$(awk -v a="$TAKE_W" -v s="$BR_SCALE" 'BEGIN { printf "%d", a / s }')
  h=$(awk -v a="$TAKE_H" -v s="$BR_SCALE" 'BEGIN { printf "%d", a / s }')
  # Occluded and background windows are throttled by default; the window is prepared behind the terminal.
  _x "$BR_CHROME" --kiosk --user-data-dir="$prof" --no-first-run --no-default-browser-check \
    --disable-gpu --force-device-scale-factor="$BR_SCALE" --force-dark-mode --window-position=0,0 \
    --window-size="$w,$h" --remote-debugging-port="$BR_PORT" --disable-infobars --hide-scrollbars \
    --disable-session-crashed-bubble --password-store=basic --disable-features=Translate,MediaRouter \
    --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling \
    --no-pings --disable-sync about:blank >"$TAKE_TMP/chrome.log" 2>&1 &
  BR_PID=$!
  TAKE_KILL_PIDS+=("$BR_PID")
  for _ in $(seq 150); do
    local w
    for w in $(_x xdotool search --class "^Chromium-browser$" 2>/dev/null); do
      _x xwininfo -id "$w" 2>/dev/null | grep -q 'IsViewable' && { BR_WID=$w; break; }
    done
    [ -n "$BR_WID" ] && break
    sleep 0.1
  done
  [ -n "$BR_WID" ] || take_die "Chromium window did not appear: $(tail -3 "$TAKE_TMP/chrome.log")"
  _x xdotool windowmove "$BR_WID" 0 0 windowsize "$BR_WID" "$TAKE_W" "$TAKE_H"
  _x xdotool windowraise "$TAKE_WID" windowfocus "$TAKE_WID"
  _br_cdp eval '1' >/dev/null || take_die "no DevTools on port $BR_PORT"
  take_log "browser ready (window $BR_WID)"
}

br_open() {
  _br_cdp nav "file://$TAKE_WORK/$1" || take_die "could not load $1"
  _br_cdp wait 'document.documentElement.classList.contains("nfl-on") && document.querySelectorAll(".nfl-f").length > 0' 10 >/dev/null \
    || take_die "$1 did not lay out"
  _x xdotool windowraise "$BR_WID" windowfocus "$BR_WID"
  [ -n "${2:-}" ] && take_mark "$2"
  # The pointer is on the page from the first frame of the visit: log where it rests.
  _take_event "$(printf '"kind":"move","x":%d,"y":%d' "$BR_X" "$BR_Y")"
  sleep 0.15
}

# Puts the terminal back over the browser and proves it from a grabbed frame (the terminal is dark, the blank
# page is white). Chromium in kiosk mode can finish going full screen after br_start has raised the terminal,
# and on a bare X server that leaves its blank page on top: the 2026-12-11 15:22 take lost its first 255 s so.
br_behind() {
  local i m
  for i in 1 2 3 4 5 6 7 8 9 10; do
    _x xdotool windowraise "$TAKE_WID" windowfocus "$TAKE_WID"
    sleep 0.5
    m=$(ffmpeg -hide_banner -loglevel error -nostdin -f x11grab -video_size "${TAKE_W}x${TAKE_H}" -i "$TAKE_DISPLAY"       -frames:v 1 -vf scale=64:36,format=gray -f rawvideo - 2>/dev/null | od -An -v -tu1 | awk '{ for (i = 1; i <= NF; i++) { s += $i; n++ } } END { printf "%d", n ? s / n : 255 }')
    [ "${m:-255}" -lt 80 ] && { take_log "terminal on top (mean $m, try $i)"; return 0; }
  done
  take_die "the browser stays over the terminal (mean $m)"
}

br_close() {
  _x xdotool windowraise "$TAKE_WID" windowfocus "$TAKE_WID"
  sleep 0.1
}

# Box of what the JS expression returns (an element, or {x, y, width, height} in CSS px), in take pixels.
br_rect() {
  _br_cdp eval "(() => { const e = ($1); if (!e) return ''; const r = e.getBoundingClientRect ? e.getBoundingClientRect() : e, k = devicePixelRatio;
    return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * k)).join(' '); })()" | tr -d '"'
}

# Pointer: place without logging (off camera), glide with logging.
br_place() { BR_X=$1; BR_Y=$2; _x xdotool mousemove "$1" "$2"; }
br_glide() {
  local x1=$1 y1=$2 dur=${3:-1.0} n i x y
  n=$(awk -v d="$dur" 'BEGIN { printf "%d", d * 30 }'); [ "$n" -lt 2 ] && n=2
  for ((i = 1; i <= n; i++)); do
    read -r x y < <(awk -v a="$BR_X" -v b="$BR_Y" -v c="$x1" -v d="$y1" -v i="$i" -v n="$n" \
      'BEGIN { p = i / n; e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ^ 3 / 2; printf "%d %d", a + (c - a) * e, b + (d - b) * e }')
    _x xdotool mousemove "$x" "$y"
    _take_event "$(printf '"kind":"move","x":%d,"y":%d' "$x" "$y")"
    sleep 0.028
  done
  BR_X=$x1; BR_Y=$y1
}
br_click() {
  _take_event "$(printf '"kind":"click","x":%d,"y":%d' "$BR_X" "$BR_Y")"
  _x xdotool click 1
}
br_key() { _x xdotool key "$@"; }
br_type() {
  local s=$1 i
  for ((i = 0; i < ${#s}; i++)); do
    _x xdotool type --delay 0 -- "${s:i:1}"
    _take_ms_sleep "$TAKE_TYPE_MIN_MS" "$TAKE_TYPE_MAX_MS"
  done
}
# Centre of a box "x y w h" -> "cx cy"
br_mid() { echo $(( $1 + $3 / 2 )) $(( $2 + $4 / 2 )); }
