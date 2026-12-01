#!/bin/bash
# The demo on a QNX 8.0 guest (docs/design.md section 6.2): profile SQLite's
# own benchmark, speedtest1, in wall mode and in CPU mode, and write the flame
# graphs.
#
#   scripts/qnx-demo.sh [OUTDIR] [SECONDS]     (default evidence/demo, 20)
#
# OUTDIR gets, for st1-wall and st1-cpu: the text and JSON report, folded
# stacks, a standalone SVG, a speedscope file, a standalone HTML report and
# the agent's summary line. Raw .nfl recordings go to evidence/raw/demo/
# (gitignored). speedtest1's own output is discarded on the guest: it prints
# timings, and this project publishes shares only.
#
# Needs: scripts/fetch-sources.sh and `make qnx qnx-sqlite` done, the SDP
# environment loaded, and the guest's host key in known_hosts. Settings:
# NTOFLAME_HOST, NTOFLAME_PORT, NTOFLAME_KEY, NTOFLAME_RDIR as in
# scripts/qnx-accuracy.sh; ST1_SIZE (speedtest1 --size, default 100): raise it
# if speedtest1 finishes before both recordings do; ST1_ARGS: more speedtest1
# options (default "--cachesize 100000", a page cache large enough that the
# benchmark computes as well as reads; with SQLite's small default cache it
# spends nearly all its time fetching pages from the disk driver).
set -u
# stop speedtest1 and wait until the kernel has let go of its file (copying over a running binary fails with Resource busy)
KILL1='slay -f speedtest1 >/dev/null 2>&1; w=0; while pidin -F %N | grep -q speedtest1 && [ $w -lt 40 ]; do sleep 0.25; w=$((w+1)); done; sleep 1'

out="${1:-evidence/demo}"; secs="${2:-20}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"
size="${ST1_SIZE:-100}"
args="${ST1_ARGS---cachesize 100000}"

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
[ -x build/qnx/speedtest1 ] || { echo "run 'make qnx qnx-sqlite' first" >&2; exit 1; }
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
raw=evidence/raw/demo
mkdir -p "$out" "$raw"

"${SSH[@]}" "mkdir -p $rdir" || { echo "cannot reach $host on port $port" >&2; exit 1; }
"${SSH[@]}" "$KILL1; cat > $rdir/speedtest1 && chmod 755 $rdir/speedtest1" < build/qnx/speedtest1 || exit 1
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
{
  echo "guest: $("${SSH[@]}" uname -a)"
  echo "cpus: $ncpu (nothing pinned)"
  echo "workload: speedtest1 --size $size $args $rdir/st1.db (SQLite $(cat third_party/sqlite/VERSION 2>/dev/null))"
  echo "seconds per recording: $secs"
  echo "host: $(qemu-system-x86_64 --version 2>/dev/null | head -1); kernel $(uname -r)"
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "repo: $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- target host || echo ' plus uncommitted changes')"
} > "$out/setup.txt"

# one MODE: a fresh speedtest1 run, recorded from 2 s after its start.
one() {
  local mode="$1" name="st1-$1"
  "${SSH[@]}" "$KILL1; cd $rdir && rm -f st1.db st1.db-journal && (./speedtest1 --size $size $args $rdir/st1.db > /dev/null 2>&1 &); sleep 2; pidin -F '%a %N' | grep speedtest1 | head -1" > "$raw/$name.pid"
  local pid; pid=$(awk '{print $1}' "$raw/$name.pid")
  [ -n "$pid" ] || { echo "$name: speedtest1 did not start" >&2; return 1; }
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d "$secs" --mode "$mode" \
      -o "$raw/$name.nfl" 2> "$out/$name.agent.txt" || { cat "$out/$name.agent.txt" >&2; return 1; }
  grep -q "the target exited" "$out/$name.agent.txt" && echo "$name: speedtest1 ended before the recording did; raise ST1_SIZE" >&2
  "${SSH[@]}" "$KILL1; rm -f $rdir/st1.db $rdir/st1.db-journal"
  "${NF[@]}" symbolize "$raw/$name.nfl" --bin build/qnx -o "$raw/$name.sym.json" 2>/dev/null
  "${NF[@]}" report "$raw/$name.sym.json" --top 15 > "$out/$name.report.txt"
  "${NF[@]}" report "$raw/$name.sym.json" --json > "$out/$name.report.json"
  "${NF[@]}" report "$raw/$name.sym.json" --html "$out/$name.html" > /dev/null
  "${NF[@]}" fold "$raw/$name.sym.json" -o "$out/$name.folded.txt" 2>/dev/null
  "${NF[@]}" svg "$raw/$name.sym.json" -o "$out/$name.svg" 2>/dev/null
  "${NF[@]}" view "$raw/$name.sym.json" --no-open -o "$out/$name.speedscope.json" > /dev/null 2>&1
  echo "$name: $(grep -c . "$out/$name.folded.txt") distinct stacks"
}

one wall || exit 1
one cpu || exit 1
sed -n '1,40p' "$out/st1-wall.report.txt"
