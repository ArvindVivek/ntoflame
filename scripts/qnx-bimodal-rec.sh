#!/bin/bash
# Does attaching the profiler change how long the --cachesize 100000 run takes?
# Alternates (U) the run with no profiler and (R) the same run recorded by ntoflame in
# wall mode until it exits, so slow phases of the host hit both. Wall-clock seconds from
# starting speedtest1 to its end are printed, one line per run: round, mode, seconds.
#   scripts/qnx-bimodal-rec.sh ROUNDS [OUTFILE] [SPEEDTEST1 OPTIONS (default --cachesize 100000)]
# Needs a running guest, `make qnx qnx-sqlite`, the SDP environment loaded.
set -u
rounds="${1:-6}"; out="${2:-/dev/stdout}"; args="${3---cachesize 100000}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"; port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"; rdir=/data/nf
repo=$(cd "$(dirname "$0")/.." && pwd); cd "$repo" || exit 1
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
"${SSH[@]}" "mkdir -p $rdir; cat > $rdir/speedtest1 && chmod 755 $rdir/speedtest1" < build/qnx/speedtest1 || exit 1
mkdir -p evidence/raw/bimodal
fin() { awk -v r="$3" -v m="$1" -v a="${2/,/.}" -v b="${EPOCHREALTIME/,/.}" 'BEGIN{printf "%d %s %.1f\n", r, m, b-a}' >> "$out"; }
unrec() { # unrec ROUND
  local t0=$EPOCHREALTIME
  "${SSH[@]}" "cd $rdir && rm -f st1.db st1.db-journal && ./speedtest1 --size 100 $args $rdir/st1.db > /dev/null 2>&1; rm -f st1.db st1.db-journal"
  fin U "$t0" "$1"
}
rec() { # rec ROUND
  local t0=$EPOCHREALTIME pid
  pid=$("${SSH[@]}" "cd $rdir && rm -f st1.db st1.db-journal && (./speedtest1 --size 100 $args $rdir/st1.db > /dev/null 2>&1 &); w=0; while [ \$w -lt 50 ]; do p=\$(pidin -F '%a %N' | grep speedtest1 | head -1); [ -n \"\$p\" ] && break; sleep 0.1; w=\$((w+1)); done; echo \$p" | awk '{print $1}')
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d 300 --mode wall -o "evidence/raw/bimodal/r$1.nfl" 2> "evidence/raw/bimodal/r$1.agent.txt"
  fin R "$t0" "$1"
  "${SSH[@]}" "rm -f $rdir/st1.db $rdir/st1.db-journal"
}
for r in $(seq 1 "$rounds"); do
  if [ $((r % 2)) = 1 ]; then unrec "$r"; rec "$r"; else rec "$r"; unrec "$r"; fi
done
