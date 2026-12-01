#!/bin/bash
# What happens when the target exits while ntoflame is recording it. On QNX 8.0
# a process that exits while another process has its /proc/<pid>/as open is
# stopped by the kernel (state STOPPED, why TERMINATED, process flag
# _NTO_PF_TERMING) until the debugger lets go, so a profiler that keeps its
# descriptors open leaves the target hanging at exit. The agent now treats that
# state as "the target is gone" and closes its descriptors. This script checks,
# for three targets, that the recording ends because the target exited, quickly,
# and that the target really finished (its own output is complete and it is
# gone from `pidin`). Writes evidence/probes/target-exit-<n>cpu.txt.
#
#   scripts/qnx-exit-check.sh
#
# Needs: the SDP environment, `make qnx qnx-sqlite`, a running guest. Settings as
# in scripts/qnx-accuracy.sh.
set -u
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
SSH=(ssh -n -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
raw=evidence/raw/exit-check
mkdir -p "$raw"
for b in nftarget speedtest1; do
  ssh -o BatchMode=yes -o LogLevel=ERROR -p "$port" -i "$key" "$host" \
    "mkdir -p $rdir && slay -f $b >/dev/null 2>&1; sleep 1; cat > $rdir/$b && chmod 755 $rdir/$b" < build/qnx/$b || exit 1
done
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
out="evidence/probes/target-exit-${ncpu}cpu.txt"
fail=0

# check NAME START-COMMAND PROCESS-NAME DONE-PATTERN LOGFILE
#   START-COMMAND starts the target in the background on the guest, output to LOGFILE.
check() {
  local name="$1" start="$2" proc="$3" done="$4" log="$5" pid t0 t1 line n
  "${SSH[@]}" "slay -f $proc >/dev/null 2>&1; cd $rdir && rm -f $log st1.db st1.db-journal; ($start) ; sleep 1" > /dev/null
  pid=$("${SSH[@]}" "pidin -F '%a %N'" | awk -v p="$proc" '$2 ~ p {print $1; exit}')
  if [ -z "$pid" ]; then echo "RESULT exit-$name FAIL the target did not start"; fail=1; return; fi
  t0=$(date +%s)
  line=$("${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d 120 --mode wall -o "$raw/$name.nfl" 2>&1 | grep '^ntoflame-agent:')
  t1=$(date +%s)
  sleep 1
  echo "-- $name"
  echo "$line" | sed 's/; output: .*//'
  n=$("${SSH[@]}" "pidin -F '%a %N' | grep -c ' $proc\$'")
  local complete; complete=$("${SSH[@]}" "grep -c '$done' $rdir/$log")
  local ended=no; echo "$line" | grep -q 'the target exited' && ended=yes
  if [ "$ended" = yes ] && [ "$n" = 0 ] && [ "$complete" -ge 1 ] && [ $((t1 - t0)) -lt 60 ]; then
    echo "RESULT exit-$name PASS the recording ended because the target exited, the target finished (its own output is complete, no $proc left in pidin)"
  else
    echo "RESULT exit-$name FAIL ended_because_target_exited=$ended processes_left=$n output_complete=$complete"
    fail=1
  fi
  "${SSH[@]}" "slay -f $proc >/dev/null 2>&1; rm -f $rdir/st1.db $rdir/st1.db-journal $rdir/$log" > /dev/null
}

{
  echo "The target exits while it is being recorded, $ncpu vCPUs, $(date -u +%Y-%m-%d), commit $(git rev-parse --short HEAD)."
  echo "Script: scripts/qnx-exit-check.sh. Each recording was started with a 120 s limit; a pass means it"
  echo "ended on its own, because the target exited, and the target ran to its end."
  echo
  check one-thread  "on -C 0 ./nftarget spin -t 6 -o $rdir/ex.info > $rdir/ex.log 2>&1 &"  nftarget "^truth spin" ex.log
  check two-threads "on -C 0 ./nftarget contend -t 6 -o $rdir/ex.info > $rdir/ex.log 2>&1 &" nftarget "^truth contend" ex.log
  check speedtest1  "./speedtest1 --size 10 --cachesize 100000 $rdir/st1.db > $rdir/ex.log 2>&1 &" speedtest1 "TOTAL" ex.log
} 2>&1 | tee "$out"
grep -q 'RESULT .* FAIL' "$out" && exit 1
exit 0
