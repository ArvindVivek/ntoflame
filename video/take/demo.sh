#!/bin/bash
# The ntoflame demo take: one continuous screen recording of a real terminal session against the QNX 8.0
# guest. Writes video/footage/take.mp4 and take.events.json. See video/take/README.md.
#
# Run in WSL (Ubuntu), with the guest up:
#   GUEST_CPUS=4 ~/bin/qnx-guest.sh start ntoflame 2301
#   bash "/mnt/c/.../ntoflame/video/take/demo.sh"      # RUN_DIR defaults to ~/qnx/ntoflame (the built clone)
#   ~/bin/qnx-guest.sh stop ntoflame
#
# The flow below is the pipeline's smoke take (about 25 s): uname over ssh, one real 4 s recording of a
# spinning test program, and pidin in a second pane. The film's full flow replaces it.
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# ---------- look (from video/src/kit/theme.ts) ----------
TAKE_FONT="JetBrains Mono"
TAKE_FONT_SIZE=22
TAKE_BG="#110f0d"
TAKE_FG="#f1ebe2"
TAKE_CURSOR="#f29a4a"
TAKE_PALETTE=('#1b1815' '#e77b6a' '#86c995' '#f29a4a' '#8fa2b6' '#c99bd6' '#7fc4c0' '#d8d0c4'
              '#6f665c' '#f08f7f' '#9fd8ab' '#f6b77c' '#a9bccd' '#dbb3e6' '#9fd6d2' '#f1ebe2')
TAKE_PS1='\[\e[1;33m\]$\[\e[0m\] '
TAKE_TMUX_CONF="$HERE/tmux.conf"
TAKE_RC="$HERE/rc.sh"
. "$HERE/lib.sh"
. "$HERE/rc.sh"

GUEST_PORT=${GUEST_PORT:-2301}
guest true 2>/dev/null || take_die "the QNX guest does not answer on port $GUEST_PORT: GUEST_CPUS=4 ~/bin/qnx-guest.sh start ntoflame $GUEST_PORT"
[ -f "$RUN_DIR/host/bin/ntoflame.ts" ] || take_die "RUN_DIR=$RUN_DIR has no host/bin/ntoflame.ts"

# Off camera: start the test program (7 ms in spin_a, 3 ms in spin_b, forever) on CPU 1 and read its pid.
guest "slay -f nftarget >/dev/null 2>&1; cd /data/nf && (on -C 1 ./nftarget spin -t 0 -o spin.info > /dev/null 2>&1 &)"
sleep 1
PID=$(guest "head -1 /data/nf/spin.info" | awk '{print $2}')
[ -n "$PID" ] || take_die "nftarget did not start on the guest"
stop_target() { guest "slay -f nftarget" >/dev/null 2>&1; true; }

take_start
L=$TAKE_PANE0
take_title "$L" "host: ntoflame"
R=$(take_split h 42 "QNX 8.0 guest")
take_focus "$L"
sleep 0.5

take_record_start
take_pause 1.2
take_type "$L" "guest uname -a"
take_wait_for "$L" '^QNX ' 15
take_pause 0.4
take_mark uname "QNX 8.0 on x86_64" --line "$L" '^QNX '
take_pause 1.6
take_type "$L" "ntoflame record root@127.0.0.1 --port $GUEST_PORT -p $PID -d 4 -o /tmp/smoke.nfl"
take_mark rec-start "Recording"
take_wait_for "$L" 'Saved the recording' 40
take_mark rec-done "Recorded" --line "$L" 'recorded [0-9]+ samples'
take_pause 1.6
take_type "$R" "guest \"pidin -F '%a %b %N %J'\" | head -n 14"
take_wait_for "$R" 'procnto' 15
take_pause 0.4
take_mark pidin "Threads on the guest" --block "$R" 'pid +tid' 'procnto.*$'
take_pause 2.5
take_record_stop
stop_target
exit 0
