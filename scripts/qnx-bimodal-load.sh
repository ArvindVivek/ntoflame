#!/bin/bash
# Is the variable run time of the larger-cache run caused by other disk traffic on the
# host? Each round runs `speedtest1 --cachesize 100000` twice, once on a quiet host (Q)
# and once while a writer on the same host disk keeps writing and fsyncing 256 MB files
# (L), alternating which goes first. The load file is on the same filesystem as the
# guest's disk image. One line per run: round, mode, seconds.
#   scripts/qnx-bimodal-load.sh ROUNDS [OUTFILE] [SPEEDTEST1 OPTIONS]
set -u
rounds="${1:-6}"; out="${2:-/dev/stdout}"; args="${3---cachesize 100000}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"; port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"; rdir=/data/nf
repo=$(cd "$(dirname "$0")/.." && pwd); cd "$repo" || exit 1

SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -p "$port" -i "$key" "$host")
"${SSH[@]}" "mkdir -p $rdir; cat > $rdir/speedtest1 && chmod 755 $rdir/speedtest1" < build/qnx/speedtest1 || exit 1
# LOAD=disk (default): a writer fsyncing 256 MB files; cpu: one busy loop per host CPU.
loader() {
  if [ "${LOAD:-disk}" = cpu ]; then
    local n; n=$(nproc)
    for ((k = 0; k < n; k++)); do yes > /dev/null & done; wait
  else
    while :; do dd if=/dev/zero of=evidence/raw/hostload.tmp bs=1M count=256 conv=fsync 2> /dev/null; done
  fi
}
run() { # run MODE ROUND
  local t0=$EPOCHREALTIME t1 lp=""
  if [ "$1" = L ]; then loader & lp=$!; sleep 2; t0=$EPOCHREALTIME; fi
  "${SSH[@]}" "cd $rdir && rm -f st1.db st1.db-journal && ./speedtest1 --size 100 $args $rdir/st1.db > /dev/null 2>&1; rm -f st1.db st1.db-journal"
  t1=$EPOCHREALTIME
  if [ -n "$lp" ]; then kill "$lp" 2> /dev/null; wait "$lp" 2> /dev/null; pkill -x dd 2> /dev/null; pkill -x yes 2> /dev/null; rm -f evidence/raw/hostload.tmp; fi
  awk -v r="$2" -v m="$1" -v a="${t0/,/.}" -v b="${t1/,/.}" 'BEGIN{printf "%d %s %.1f\n", r, m, b-a}' >> "$out"
}
for r in $(seq 1 "$rounds"); do
  if [ $((r % 2)) = 1 ]; then run Q "$r"; run L "$r"; else run L "$r"; run Q "$r"; fi
done
