#!/bin/bash
# Why P8 and P9 first reported 0 stacks, and what the frame-pointer walker
# cannot unwind. Writes evidence/probes/unwind-check-<n>cpu.txt.
#
# Three questions, each answered by a run on the guest:
#   1. Do libunwind-nto and libbacktrace fail while the probe holds the
#      target's ctl open for writing (-w 1), and with what errno?
#   2. Do they work when the probe leaves that write open free (-w 0)?
#   3. On the same workload built with -fomit-frame-pointer, how many stacks
#      does each method bring back to the thread's entry function?
#
# Needs: the SDP environment, `make qnx qnx-unwind qnx-nofp`, a running guest.
#   scripts/qnx-unwind-check.sh [user@host]      (default root@127.0.0.1)
host="${1:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
for b in nftarget nftarget-nofp nfprobe nfprobe-unwind nfprobe-bt; do
  [ -x "build/qnx/$b" ] || { echo "build/qnx/$b is missing: run 'make qnx qnx-unwind qnx-nofp'" >&2; exit 1; }
done
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
"${SSH[@]}" "mkdir -p $rdir/lib" || { echo "cannot reach $host on port $port" >&2; exit 1; }
tar cf - -C build/qnx nftarget nftarget-nofp nfprobe nfprobe-unwind nfprobe-bt |
  "${SSH[@]}" "cd $rdir && tar xf -" || exit 1
L="${QNX_TARGET:?load the SDP environment first}/x86_64"
tar chf - -C "$L/usr/lib" libunwind-nto.so.0 libunwind-x86_64.so.8 libunwind.so.8 \
    -C "$L/lib" libbacktrace.so.1 | "${SSH[@]}" "cd $rdir/lib && tar xf -" || exit 1
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
out="evidence/probes/unwind-check-${ncpu}cpu.txt"

{
  echo "Library unwinders against the frame-pointer walker ($(date -u +%Y-%m-%d), $ncpu vCPU(s))"
  echo "Script: scripts/qnx-unwind-check.sh at commit $(git rev-parse --short HEAD). Workload: nftarget libc"
  echo "(two threads in pthread_mutex_lock and write; a stack passes when it reaches worker_main)."
  echo "300 stacks per run. cost_us is an internal figure and is not published."
  echo
  "${SSH[@]}" "sh -s $rdir $ncpu" <<'GUEST'
D=$1; N=$2
T=0; [ "$N" -ge 2 ] && T=1
cd "$D" || exit 1
hide() { sed 's/cost_us=[0-9.]*/cost_us=[kept local]/'; }
endtarget() { slay -f nftarget nftarget-nofp >/dev/null 2>&1; sleep 1; }
endtarget
(on -C $T ./nftarget libc -t 0 -o $D/uc.info >/dev/null 2>&1 &); sleep 1
echo "== 1. Target built with frame pointers; the probe holds the write open (-w 1)"
for b in nfprobe-unwind nfprobe-bt; do
  echo "-- $b"; LD_LIBRARY_PATH=$D/lib on -C 0 ./$b walk -i $D/uc.info -n 300 -w 1 2>&1 | grep RESULT | hide
done
echo
echo "== 2. Same target; the probe opens read-only and leaves the write open to the library (-w 0)"
for b in nfprobe-unwind nfprobe-bt; do
  echo "-- $b"; LD_LIBRARY_PATH=$D/lib on -C 0 ./$b walk -i $D/uc.info -n 300 -w 0 2>&1 | grep RESULT | hide
done
endtarget
(on -C $T ./nftarget-nofp libc -t 0 -o $D/uc.info >/dev/null 2>&1 &); sleep 1
echo
echo "== 3. Target built with -O2 -fomit-frame-pointer (make qnx-nofp)"
echo "-- nfprobe (frame-pointer walker, with its own hold)"
on -C 0 ./nfprobe walk -i $D/uc.info -n 300 2>&1 | grep "RESULT P6" | hide
for b in nfprobe-unwind nfprobe-bt; do
  echo "-- $b -w 0"; LD_LIBRARY_PATH=$D/lib on -C 0 ./$b walk -i $D/uc.info -n 300 -w 0 2>&1 | grep "RESULT P[89]" | hide
done
endtarget
rm -f $D/uc.info
GUEST
} > "$out" 2>&1
cat "$out"
