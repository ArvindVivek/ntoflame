#!/bin/bash
# Why does the run with the larger page cache take a variable time (35% to 62% fewer
# samples)? Wall-clock time of whole speedtest1 runs, no profiler attached, alternating
# the default cache (A) and --cachesize 100000 (B), so slow phases of the host hit both.
#   scripts/qnx-bimodal-check.sh ROUNDS [OUTFILE] [SPEEDTEST1 EXTRA OPTIONS]
# Needs a running guest and `make qnx-sqlite`. Each output line: round, mode, seconds.
# Seconds * 499 is the number of samples a wall-mode recording of that run takes.
set -u
rounds="${1:-10}"; out="${2:-/dev/stdout}"; extra="${3:-}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"; port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"; rdir=/data/nf
repo=$(cd "$(dirname "$0")/.." && pwd); cd "$repo" || exit 1
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -p "$port" -i "$key" "$host")
"${SSH[@]}" "mkdir -p $rdir; cat > $rdir/speedtest1 && chmod 755 $rdir/speedtest1" < build/qnx/speedtest1 || exit 1
one() { # one MODE ARGS ROUND
  local t0 t1
  t0=$EPOCHREALTIME
  "${SSH[@]}" "cd $rdir && rm -f st1.db st1.db-journal && ./speedtest1 --size 100 $2 $extra $rdir/st1.db > /dev/null 2>&1; rm -f st1.db st1.db-journal"
  t1=$EPOCHREALTIME
  awk -v r="$3" -v m="$1" -v a="${t0/,/.}" -v b="${t1/,/.}" 'BEGIN{printf "%d %s %.1f\n", r, m, b-a}' >> "$out"
}
for r in $(seq 1 "$rounds"); do
  if [ $((r % 2)) = 1 ]; then one A "" "$r"; one B "--cachesize 100000" "$r"
  else one B "--cachesize 100000" "$r"; one A "" "$r"; fi
done
