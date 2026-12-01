#!/bin/bash
# What happens on a guest with two or more CPUs when the agent runs above the
# target (--priority 11; the workloads run at 10), against the default there,
# which leaves the agent's priority alone. Writes
# evidence/probes/priority-<n>cpu.txt. This is the measurement behind the
# decision that the agent raises its priority by default only on one CPU.
#
#   scripts/qnx-priority-check.sh [SECONDS]      (default 20 per recording)
#
# Needs: the SDP environment, `make qnx qnx-sqlite`, a running guest with two
# or more CPUs. Settings as in scripts/qnx-accuracy.sh.
set -u
# stop speedtest1 and wait until the kernel has let go of its file (copying over a running binary fails with Resource busy)
KILL1='slay -f speedtest1 >/dev/null 2>&1; w=0; while pidin -F %N | grep -q speedtest1 && [ $w -lt 40 ]; do sleep 0.25; w=$((w+1)); done; sleep 1'
secs="${1:-20}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
SSH=(ssh -n -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
raw=evidence/raw/priority
mkdir -p "$raw"
for b in nftarget speedtest1; do
  ssh -o BatchMode=yes -o LogLevel=ERROR -p "$port" -i "$key" "$host" \
    "mkdir -p $rdir && slay -f $b >/dev/null 2>&1; cat > $rdir/$b && chmod 755 $rdir/$b" < build/qnx/$b || exit 1
done
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
[ "$ncpu" -ge 2 ] || { echo "this check is for two or more CPUs; the guest has $ncpu" >&2; exit 1; }
out="evidence/probes/priority-${ncpu}cpu.txt"

states() { sed -n '/^What the threads were doing/,/^$/p' | grep -E '^ +[A-Z]+ +[0-9.]+%'; }

# rec NAME MODE PID [agent options]: record, print the agent's summary line
rec() {
  local name="$1" mode="$2" pid="$3"; shift 3
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d "$secs" --mode "$mode" \
      -o "$raw/$name.nfl" "$@" 2>&1 | grep -E "recorded|note|Note"
}
spin() {
  "${SSH[@]}" "slay -f nftarget >/dev/null 2>&1; cd $rdir && rm -f pc.info && (on -C 1 ./nftarget spin -t 0 -o $rdir/pc.info >/dev/null 2>&1 &); sleep 1"
  local pid; pid=$("${SSH[@]}" "head -1 $rdir/pc.info" | awk '{print $2}')
  rec "$@" cpu "$pid" "${EXTRA[@]}"
  "${SSH[@]}" "slay -f nftarget >/dev/null 2>&1; rm -f $rdir/pc.info"
}
st1() {
  "${SSH[@]}" "$KILL1; cd $rdir && rm -f st1.db st1.db-journal && (./speedtest1 --size 100 --cachesize 100000 $rdir/st1.db >/dev/null 2>&1 &); sleep 2"
  local pid; pid=$("${SSH[@]}" "pidin -F '%a %N'" | awk '$2 ~ /speedtest1/ {print $1; exit}')
  rec "$@" wall "$pid" "${EXTRA[@]}"
  "${SSH[@]}" "$KILL1; rm -f $rdir/st1.db $rdir/st1.db-journal"
  "${NF[@]}" report "$raw/$1.nfl" --bin build/qnx | states
}

# contend NAME [agent options]: two never-blocking workers share CPU 1; the answer is
# their own CPU clocks (nftarget prints it when it is stopped). Prints the measured
# RUNNING share of the workers, overall and per thread, against that truth.
contend() {
  local name="$1"
  "${SSH[@]}" "$KILL1; slay -f nftarget >/dev/null 2>&1; cd $rdir && rm -f pc.info && (on -C 1 ./nftarget contend -t 0 -o $rdir/pc.info > $rdir/truth-pc.log 2>&1 &); sleep 1"
  local pid; pid=$("${SSH[@]}" "head -1 $rdir/pc.info" | awk '{print $2}')
  rec "$name" wall "$pid" "${EXTRA[@]}"
  "${SSH[@]}" "slay -f nftarget >/dev/null 2>&1; sleep 1; cat $rdir/truth-pc.log; rm -f $rdir/pc.info $rdir/truth-pc.log" > "$raw/$name.truth"
  "${NF[@]}" fold "$raw/$name.nfl" --bin build/qnx --per-thread -o "$raw/$name.folded" 2>/dev/null
  grep '^truth' "$raw/$name.truth"
  awk '/contend_work/ { n=$NF; split($0, p, ";"); t=p[1]; tot[t]+=n; all+=n
         if ($0 !~ /;\[[^;]*\] [0-9]+$/) { run[t]+=n; runall+=n } }
       END { printf "measured: RUNNING %.1f%% of %d worker samples;", 100*runall/all, all
             for (t in tot) printf " %s %.1f%%;", t, 100*run[t]/tot[t]; printf "\n" }' "$raw/$name.folded"
}

{
  echo "Agent priority on $ncpu CPUs: left alone (the default there) against raised above the target"
  echo "$(date -u +%Y-%m-%d), $ncpu vCPUs, $secs s per recording, commit $(git rev-parse --short HEAD)."
  echo "Script: scripts/qnx-priority-check.sh. The workloads run at priority 10; --priority 11 puts"
  echo "the agent one above them. Lines starting ntoflame-agent are the agent's own summaries."
  echo
  echo "== nftarget spin (one thread that never blocks, pinned to CPU 1), CPU mode"
  echo "-- default (priority left alone)"; EXTRA=(); spin spin-default
  echo "-- --priority 11";                 EXTRA=(--priority 11); spin spin-raised
  echo
  echo "== SQLite speedtest1 (nothing pinned), wall mode, with the share of samples per thread state"
  echo "-- default (priority left alone)"; EXTRA=(); st1 st1-default
  echo "-- --priority 11";                 EXTRA=(--priority 11); st1 st1-raised
  echo
  echo "== nftarget contend (two workers that never block, both on CPU 1), wall mode: the truth is the"
  echo "== workers' own CPU clocks, printed by nftarget; compare the RUNNING share the agent measured"
  echo "-- default (priority left alone)"; EXTRA=(); contend contend-default
  echo "-- --priority 11";                 EXTRA=(--priority 11); contend contend-raised
} > "$out" 2>&1
cut -c1-400 "$out"
