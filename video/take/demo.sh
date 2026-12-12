#!/bin/bash
# The ntoflame demo take, "The dive": one continuous screen recording of a real terminal session and a real
# browser against the QNX 8.0 guest. Writes video/footage/take.mp4 and take.events.json.
# Flow, marks and dwell follow docs/15 section 1.2 of the planning repo; video/take/README.md lists where
# this take differs and why.
#
# Run in WSL (Ubuntu), with the guest up and ANTHROPIC_API_KEY in the environment (never printed):
#   GUEST_CPUS=2 ~/bin/qnx-guest.sh start ntoflame 2301
#   bash -l ".../ntoflame/video/take/demo.sh"         # RUN_DIR defaults to ~/qnx/ntoflame (the built clone)
#   ~/bin/qnx-guest.sh stop ntoflame
# REHEARSE=1 records short runs (-d 15) into /tmp/nf-rehearsal instead of footage/. It makes no live call: explain
# replays the saved reply of evidence/explain, so the flow and the marks can be checked for free.
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# ---------- look (video/src/kit/theme.ts, identity "heat") ----------
TAKE_FONT="JetBrains Mono"
TAKE_FONT_SIZE=26             # 134x36 cells of 21x43 px: pane A is exactly the 100 columns ntoflame prints
TAKE_LINE_SCALE=0.9
TAKE_BG="#110f0d"
TAKE_FG="#f1ebe2"
TAKE_CURSOR="#f29a4a"
TAKE_PALETTE=('#1b1815' '#e77b6a' '#86c995' '#f29a4a' '#8fa2b6' '#c99bd6' '#7fc4c0' '#d8d0c4'
              '#6f665c' '#f08f7f' '#9fd8ab' '#f6b77c' '#a9bccd' '#dbb3e6' '#9fd6d2' '#f1ebe2')
TAKE_PS1='\[\e[1;33m\]$\[\e[0m\] '
TAKE_TMUX_CONF="$HERE/tmux.conf"
TAKE_RC="$HERE/rc.sh"
TAKE_TYPE_MIN_MS=44           # about 17 characters a second with the key call itself (docs/15: 14 to 18), with jitter
TAKE_TYPE_MAX_MS=64
REHEARSE=${REHEARSE:-}
[ -n "$REHEARSE" ] && TAKE_OUT=/tmp/nf-rehearsal
. "$HERE/lib.sh"
. "$HERE/browser.sh"
. "$HERE/rc.sh"

# ---------- the shells' world ----------
export GUEST_PORT=${GUEST_PORT:-2301}
export TAKE_WORK=/tmp/nftake  # clean folder: every name on screen is bare
if [ -z "$REHEARSE" ]; then
  [ -n "${ANTHROPIC_API_KEY:-}" ] || take_die "ANTHROPIC_API_KEY is not set (explain --live needs it)"
  export ANTHROPIC_API_KEY
fi
# Symbols for the QNX libraries (libc's MsgSend, read, fsync) come from the SDK's target tree, as in evidence/.
export QNX_TARGET=${QNX_TARGET:-$HOME/qnx800/target/qnx}
[ -f "$QNX_TARGET/x86_64/lib/libc.so.6" ] || take_die "no QNX target libraries under QNX_TARGET=$QNX_TARGET"
[ -f "$RUN_DIR/host/bin/ntoflame.ts" ] || take_die "RUN_DIR=$RUN_DIR has no host/bin/ntoflame.ts"
[ -x "$RUN_DIR/build/qnx/speedtest1" ] || take_die "no $RUN_DIR/build/qnx (the QNX build)"
guest true 2>/dev/null || take_die "the QNX guest does not answer on port $GUEST_PORT: GUEST_CPUS=2 ~/bin/qnx-guest.sh start ntoflame $GUEST_PORT"
guest 'ls speedtest1 nftarget' >/dev/null || take_die "speedtest1 or nftarget missing in /data/nf on the guest"
grep -q '^Host qnx$' ~/.ssh/config 2>/dev/null \
  || take_die "no ssh host alias qnx: add 'Host qnx / HostName 127.0.0.1 / Port $GUEST_PORT / User root / BatchMode yes / LogLevel ERROR' to ~/.ssh/config"
rm -rf "$TAKE_WORK"; mkdir -p "$TAKE_WORK"
ln -s "$RUN_DIR/build/qnx" "$TAKE_WORK/qnx"
# record finds its agent at build/qnx/ntoflame-agent, as in the clone (no --agent on screen).
mkdir -p "$TAKE_WORK/build" && ln -s "$RUN_DIR/build/qnx" "$TAKE_WORK/build/qnx"
guest 'slay -f speedtest1 nftarget >/dev/null 2>&1; rm -f st1.db* spin.info truth.log before.nfl after.nfl spin.nfl; true'
cleanup_guest() { guest 'slay -f speedtest1 nftarget >/dev/null 2>&1; rm -f st1.db*; true' 2>/dev/null; }
trap 'rc=$?; cleanup_guest; (exit $rc); _take_cleanup' EXIT
# Off camera: one whole run first. It was added when a first try at the take ran long, on the guess that a cold
# host page cache was the cause; a probe the same day showed it was not (first run 105.6 s, warm run 106.3 s) and
# that run length follows the host's load (README, "Where this take differs from the plan"). It stays because the
# committed take was recorded with it; it changes nothing on screen.
[ -z "$REHEARSE" ] && { take_log "warm-up run (off camera)"; guest 'rm -f st1.db*; ./speedtest1 --size 100 st1.db >/dev/null 2>&1; rm -f st1.db*'; }

D1=300; D2=300
[ -n "$REHEARSE" ] && { D1=15; D2=15; }
SPIN_T=24                     # nftarget's own run time: it outlives the 10 s recording, then writes its truth line

# ---------- helpers ----------
key() { _x xdotool key "$@"; }
# Clear pane A as a person would (Ctrl+L) and drop its scrollback, so each wait sees only new output.
cls() { take_focus "$A"; key ctrl+l; sleep 0.25; tm clear-history -t "$A"; }
# Last match of an extended regex (grep -o) in a pane, joined lines.
grab() { tm capture-pane -p -J -t "$1" -S -100 | grep -Eo -- "$2" | tail -1; }
# Box of a substring on the last visible line matching a regex: subbox <pane> <line regex> <substring>
subbox() {
  local row line col
  row=$(tm capture-pane -p -t "$1" | RE="$2" awk 'BEGIN { re = ENVIRON["RE"] } $0 ~ re { r = NR - 1 } END { if (r == "") exit 1; print r }') \
    || take_die "no line /$2/ in pane $1"
  line=$(tm capture-pane -p -t "$1" | sed -n "$((row + 1))p")
  col=$(awk -v l="$line" -v s="$3" 'BEGIN { print index(l, s) - 1 }')
  [ "$col" -ge 0 ] || take_die "no '$3' on line /$2/"
  take_cellbox "$1" "$col" "$row" "${#3}" 1
}
# JS for the widest frame whose name passes a test
widest() { echo "[...document.querySelectorAll('.nfl-f')].filter((g) => { const n = g.dataset.n || ''; return $1; }).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]"; }
GRAPH='(() => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const g of document.querySelectorAll(".nfl-f")) { const r = g.getBoundingClientRect(); if (r.width < 1) continue; a = Math.min(a, r.x); b = Math.min(b, r.y); c = Math.max(c, r.right); d = Math.max(d, r.bottom); } return { x: a, y: b, width: c - a, height: d - b }; })()'
SEARCH='document.querySelector(".nfl-q")'
RESET='document.querySelector(".nfl-reset")'
go() { local b; b=$(br_rect "$1"); [ -n "$b" ] || take_die "nothing on the page for $1"; read -r mx my < <(br_mid $b); br_glide "$mx" "$my" "${2:-1.0}"; }

# ---------- layout, before frame 0 ----------
take_start
A=$TAKE_PANE0
take_title "$A" "work"
B=$(take_split h 25 "thread state now (pidin)")
tm resize-pane -t "$B" -x 33
[ "$(tm display -p -t "$A" '#{pane_width}')" -ge 100 ] || take_die "pane A is narrower than 100 columns"
# Pane B: the target's own view, redrawn every half second; it is empty until the workload exists.
take_send "$B" "while :; do s=\$(guest \"pidin -P speedtest1 -F '%N %J'\" 2>/dev/null | grep speedtest1); printf '\\033[H\\033[J%s\\n' \"\$s\"; sleep 0.5; done"
take_clear "$A"
br_start
br_place 1500 1250
sleep 2
br_behind
take_focus "$A"
sleep 1

# ---------- the take ----------
take_record_start
# The blank right end of the status line, where the film draws the QNX logo (status-right in tmux.conf ends in 16 spaces).
COLS=$(tm display -p '#{client_width}')
take_mark status-right --box $(( TAKE_X0 + (COLS - 15) * TAKE_CW )) "$TAKE_Y0" $(( 15 * TAKE_CW )) "$TAKE_CH"
take_pause 1.5
# 1. the target
take_type "$A" "guest uname -a"
take_wait_for "$A" '^QNX ' 15
take_pause 0.3
take_mark uname "QNX 8.0 on x86_64" --line "$A" '^QNX '
take_pause 1.2
# 2 and 3. the workload, started in the background; the shell prints its pid ($!), and pane B starts to show
# its thread state
take_type "$A" "guest '(./speedtest1 --size 100 st1.db >/dev/null 2>&1 & echo \$!)'"
take_mark load-start
take_wait_for "$A" '^[0-9]+ *$' 10
PID=$(grab "$A" '^[0-9]+ *$' | tr -d ' '); [ -n "$PID" ] || take_die "no pid on screen"
take_mark pid --line "$A" '^[0-9]+ *$' --value "$PID"
take_wait_for "$B" 'speedtest1' 15
take_pause 0.3
take_mark pidin-live "thread state now" --box $(take_cellbox "$B" 0 0 33 1)
take_pause 4
take_mark pidin-hold
take_pause 0.5
# 4. record the whole run (hero)
take_type "$A" "ntoflame record qnx -p $PID -d $D1 -o before.nfl --remote-out before.nfl"
take_mark rec-start
take_wait_for "$A" 'Saved the recording to before.nfl' $((D1 + 120))
take_pause 0.3
N=$(grab "$A" 'recorded [0-9,]+ samples' | grep -Eo '[0-9,]+')
take_mark rec-done "samples" --block "$A" '^ntoflame-agent: recorded' 'Saved the recording to before.nfl' --value "$N"
take_pause 3.2
take_mark rec-read
# 5. the flame graph file (written first, so the report is the last thing on screen before the dive)
take_type "$A" "ntoflame svg before.nfl --bin qnx -o before.svg"
take_wait_for "$A" 'Wrote the flame graph to before.svg' 20
take_mark svg --line "$A" 'Wrote the flame graph'
take_pause 1.0
# 6. the report; the camera dives from its disk-wait line into the browser
cls
take_type "$A" "ntoflame report before.nfl --bin qnx --top 5"
take_wait_for "$A" 'Things to know|^Threads' 20
take_pause 0.4
take_mark report
# the first [REPLY: waiting on devb-eide] row is the largest; --line would take the last, so box it by hand
WROW=$(tm capture-pane -p -t "$A" | awk '/\[REPLY: waiting on devb-eide\]/ { print NR - 1; exit }')
WLEN=$(tm capture-pane -p -t "$A" | sed -n "$((WROW + 1))p" | sed 's/[[:space:]]*$//' | awk '{ print length($0) - 2 }')
take_mark wait-first "waiting on devb-eide" --box $(take_cellbox "$A" 2 "$WROW" "$WLEN" 1) \
  --value "$(tm capture-pane -p -t "$A" | sed -n "$((WROW + 1))p" | grep -Eo '[0-9.]+%' | head -1)"
take_mark state-line "REPLY" --line "$A" '^  REPLY +[0-9.]+%' --value "$(grab "$A" '^  REPLY +[0-9.]+%' | grep -Eo '[0-9.]+%')"
take_pause 5.0
# 7. the browser: hover the widest disk wait, search, zoom into getPageNormal, reset
br_open before.svg svg-open
take_pause 2.5
LEAF=$(br_rect "$(widest "n.startsWith('[REPLY: waiting on devb-eide]')")")
read -r mx my < <(br_mid $LEAF); br_glide "$mx" "$my" 1.3
take_pause 0.3
take_mark leaf-hover "waiting on devb-eide" --box $LEAF \
  --value "$(_br_cdp eval 'document.querySelector(".nfl-d2").textContent' | grep -Eo '[0-9.]+% of all samples' | head -1)"
take_pause 3.5
go "$SEARCH" 1.0; br_click; take_pause 0.3
br_type "devb-eide"
take_pause 0.6
take_mark search "every wait on the disk" --box $(br_rect "$GRAPH") \
  --value "$(_br_cdp eval 'document.querySelector(".nfl-match").textContent' | tr -d '"')"
take_pause 3.5
br_key Escape
take_pause 0.8
go "$(widest "n.startsWith('getPageNormal')")" 1.1; br_click
take_pause 0.7
take_mark zoom-getpage "getPageNormal" --box $(br_rect "$(widest "n.startsWith('getPageNormal')")")
take_pause 3.0
go "$RESET" 0.9; br_click
take_pause 1.4
take_mark svg-close
br_close
take_pause 0.5
# 8. the model's suggestion (hero, one live call)
cls
if [ -z "$REHEARSE" ]; then
  take_type "$A" "ntoflame explain before.nfl --bin qnx --live | head -9"
else # the saved reply of evidence/explain, so a rehearsal spends no call
  cp "$RUN_DIR/evidence/explain/before.sym.json" "$TAKE_WORK/before.sym.json"
  take_type "$A" "ntoflame explain before.sym.json --replies $RUN_DIR/evidence/explain/replies | head -9"
fi
take_mark ai-start
take_wait_for "$A" 'Try \(' 120
take_pause 0.2
take_mark ai-done
take_mark sug-head --line "$A" '^1\. '
take_mark sug-try --block "$A" '^ +Try \(' '[^$ ]'
# The change below is the one suggestion 1 makes. If it is not the page cache (a speedtest1 option), the take
# stops here and is recorded again (docs/15: never splice).
tm capture-pane -p -J -t "$A" -S -100 | awk '/^1\. /{ f = 1 } f' | grep -Eqi 'page cache|cache_size|cache size|cachesize' \
  || take_die "suggestion 1 is not the page cache: $(tm capture-pane -p -J -t "$A" -S -100 | grep -E '^ +Try \(' | head -1 | cut -c1-200)"
take_pause 5.8
take_mark ai-hold
# 9. the change (hero): the page cache, speedtest1's --cachesize (speedtest1 deletes its old database itself)
# A rehearsal records only 15 s, so the first run is still using st1.db: stop it off screen. (The real take's
# record lasts until the run ends.)
[ -n "$REHEARSE" ] && guest 'slay -f speedtest1 >/dev/null 2>&1; sleep 1; true'
take_type "$A" "guest '(./speedtest1 --size 100 --cachesize 100000 st1.db >/dev/null 2>&1 & echo \$!)'"
take_mark fix-start "one change" --box $(subbox "$A" 'cachesize 100000' '--cachesize 100000')
take_wait_for "$A" '^[0-9]+ *$' 10
PID=$(grab "$A" '^[0-9]+ *$' | tr -d ' '); [ -n "$PID" ] || take_die "no pid on screen"
take_mark pid2 --line "$A" '^[0-9]+ *$' --value "$PID"
take_pause 0.3
# 10. record it again
take_type "$A" "ntoflame record qnx -p $PID -d $D2 -o after.nfl --remote-out after.nfl"
take_mark rec2-start
take_wait_for "$A" 'Saved the recording to after.nfl' $((D2 + 120))
take_pause 0.3
M=$(grab "$A" 'recorded [0-9,]+ samples' | grep -Eo '[0-9,]+')
take_mark rec2-done "samples" --block "$A" '^ntoflame-agent: recorded' 'Saved the recording to after.nfl' --value "$M"
take_pause 0.3
# 11. what changed (no clear: the after run's summary stays in view above the diff)
take_type "$A" "ntoflame diff before.nfl after.nfl --bin qnx | head -18"
take_wait_for "$A" '^changed, ' 30
take_pause 0.3
take_mark diff
take_mark counts --block "$A" '^Before: ' '^After: '
take_mark getpage-row "getPageNormal" --line "$A" '^changed, .*getPageNormal' --value "$(grab "$A" '[0-9.]+% +[0-9.]+% .*getPageNormal' | grep -Eo '[0-9.]+%' | head -2 | paste -sd' ')"
take_pause 3.8
take_mark diff-hold
# 12. the after graph, briefly
take_type "$A" "ntoflame svg after.nfl --bin qnx -o after.svg"
take_wait_for "$A" 'Wrote the flame graph to after.svg' 20
take_pause 0.8
br_open after.svg svg2-open
take_pause 1.5
go "$SEARCH" 0.9; br_click; take_pause 0.2
br_type "getPageNormal"
take_pause 0.5
take_mark svg2-search --box $(br_rect "$GRAPH") --value "$(_br_cdp eval 'document.querySelector(".nfl-match").textContent' | tr -d '"')"
take_pause 2.5
take_mark svg2-close
br_close
take_pause 0.8
# 13. a program with a known answer: 70 % of its time in spin_a (it runs SPIN_T seconds, then prints its own split)
cls
take_type "$A" "guest '(on -C 1 ./nftarget spin -t $SPIN_T -o spin.info > truth.log 2>&1 &)'"
take_mark spin-start
take_pause 0.8
take_type "$A" "guest head -1 spin.info"
take_wait_for "$A" '^pid [0-9]+' 10
SP=$(grab "$A" '^pid [0-9]+' | awk '{ print $2 }'); [ -n "$SP" ] || take_die "no nftarget pid on screen"
take_pause 0.6
take_type "$A" "ntoflame record qnx -p $SP --mode cpu -o spin.nfl --remote-out spin.nfl"
take_mark spin-rec
take_wait_for "$A" 'Saved the recording to spin.nfl' 90
take_pause 0.3
take_mark spin-rec-done
take_pause 0.4
# 14. the report against the program's own clock (the report's end holds the per-function shares)
cls
take_type "$A" "ntoflame report spin.nfl --bin qnx --top 4"
take_wait_for "$A" 'Things to know' 20
take_pause 0.3
take_mark spin-report "spin_a" --line "$A" '^ +[0-9.]+% .* spin_a ' --value "$(grab "$A" '[0-9.]+% \([0-9.]+ to [0-9.]+\) +spin_a' | head -1)"
# Off screen: wait until nftarget has finished and written its truth line (the camera dwells on the report).
end=$((SECONDS + 30))
until guest 'cat truth.log' 2>/dev/null | grep -q '^truth spin_a_ms'; do
  [ $SECONDS -gt $end ] && take_die "nftarget wrote no truth line"; sleep 0.3
done
take_pause 2.6
take_type "$A" "guest cat truth.log"
take_wait_for "$A" '^truth spin_a_ms' 15
take_pause 0.3
SHARE=$(grab "$A" 'share_a [0-9.]+' | awk '{ printf "%.1f%%", $2 * 100 }')
take_mark truth "the program's own clock" --line "$A" '^truth spin_a_ms' --value "$SHARE"
take_pause 3
take_mark truth-hold
take_pause 1
take_record_stop
exit 0
