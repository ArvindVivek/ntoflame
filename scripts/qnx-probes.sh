#!/bin/bash
# Day 0 probes on a QNX 8.0 guest (docs/qnx-probes.md, P1 to P11): push the
# probe binaries, run every check on the guest, and copy the logs back.
#
#   scripts/qnx-probes.sh [OUTDIR]        (default evidence/probes)
#
# Logs are named <check>-<n>cpu.log after the guest's CPU count, so run it once
# on a 2-vCPU guest and once on a 1-vCPU guest. On one CPU the cross-CPU
# variants of P5 cannot run; the same-CPU variant, P6 and P10 still do.
# The P7 cost numbers are internal: they go to evidence/raw/ (gitignored) and
# are removed from the copied logs.
#
# Needs: `make qnx` (and `make qnx-unwind` for P8/P9), the SDP environment, and
# the guest's host key in known_hosts. Settings as in scripts/qnx-accuracy.sh:
# NTOFLAME_HOST, NTOFLAME_PORT, NTOFLAME_KEY, NTOFLAME_RDIR.
set -u

out="${1:-evidence/probes}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
[ -x build/qnx/nfprobe ] || { echo "run 'make qnx' first" >&2; exit 1; }
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")

"${SSH[@]}" "mkdir -p $rdir/lib" || { echo "cannot reach $host on port $port" >&2; exit 1; }
bins="nftarget nfprobe ntoflame-agent"
for b in nfprobe-unwind nfprobe-bt; do [ -x "build/qnx/$b" ] && bins="$bins $b"; done
# shellcheck disable=SC2086
tar cf - -C build/qnx $bins | "${SSH[@]}" "cd $rdir && tar xf - && chmod 755 $bins" || exit 1
# The default image has no libunwind or libbacktrace; P8 and P9 load the SDP's copies.
if [ -n "${QNX_TARGET:-}" ]; then
  L="$QNX_TARGET/x86_64"
  tar chf - -C "$L/usr/lib" libunwind-nto.so.0 libunwind-x86_64.so.8 libunwind.so.8 \
      -C "$L/lib" libbacktrace.so.1 2>/dev/null | "${SSH[@]}" "cd $rdir/lib && tar xf -" 2>/dev/null
fi
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
n="${ncpu}cpu"
echo "guest has $ncpu CPU(s); logs are *-$n.log"

"${SSH[@]}" "cat > $rdir/probes.sh" <<'GUEST'
#!/bin/sh
# Runs on the QNX guest as root. $1 = directory, $2 = CPU count.
D=$1; N=$2; n=${N}cpu
T=0; [ "$N" -ge 2 ] && T=1      # CPU for the target; the probe runs on CPU 0
cd "$D" || exit 1
rm -f ./*.log ./*.csv ./*.info
endtarget() { slay -f nftarget >/dev/null 2>&1; sleep 1; }
endtarget

echo "== P1 to P4"
on -C $T ./nftarget spin -t 0 -o $D/spin.info > $D/truth-spin-A-$n.log 2>&1 &
sleep 1
on -C 0 ./nfprobe basic -i $D/spin.info 2>&1 | tee $D/p1-4-$n.log

if [ "$N" -ge 2 ]; then
  echo "== P5 A: other CPU, no hold"
  on -C 0 ./nfprobe stale -i $D/spin.info -n 2000 -m nohold -c $D/p5-nohold-$n.csv 2>&1 | tee $D/p5-nohold-$n.log
  endtarget
  echo "== P5 B: other CPU, hold"
  on -C 1 ./nftarget spin -t 0 -o $D/spin.info > $D/truth-spin-B-$n.log 2>&1 &
  sleep 1
  on -C 0 ./nfprobe stale -i $D/spin.info -n 2000 -m hold -c $D/p5-hold-$n.csv 2>&1 | tee $D/p5-hold-$n.log
fi
endtarget
echo "== P5 C: same CPU, probe at a higher priority"
on -C 0 ./nftarget spin -t 0 -o $D/spin0.info > $D/truth-spin-C-$n.log 2>&1 &
sleep 1
on -C 0 ./nfprobe stale -i $D/spin0.info -n 2000 -m nohold -P 60 -c $D/p5-samecpu-$n.csv 2>&1 | tee $D/p5-samecpu-$n.log
endtarget

echo "== P12: which READY thread did the probe push off the CPU?"
on -C $T ./nftarget contend -t 0 -o $D/contend.info > $D/truth-contend-$n.log 2>&1 &
sleep 1
on -C $T ./nfprobe preempt -i $D/contend.info -n 3000 -P 60 -c $D/p12-preempt-$n.csv 2>&1 | tee $D/p12-preempt-$n.log
endtarget

echo "== P6: stack walks out of libc"
on -C $T ./nftarget libc -t 0 -o $D/libc.info > /dev/null 2>&1 &
sleep 1
on -C 0 ./nfprobe walk -i $D/libc.info -n 1000 -c $D/p6-$n.csv 2>&1 | tee $D/p6-$n.log
if [ -x ./nfprobe-unwind ]; then
  echo "== P8: libunwind-nto"
  LD_LIBRARY_PATH=$D/lib on -C 0 ./nfprobe-unwind walk -i $D/libc.info -n 1000 -w 0 2>&1 | tee $D/p8-unwind-$n.log
fi
if [ -x ./nfprobe-bt ]; then
  echo "== P9: libbacktrace"
  LD_LIBRARY_PATH=$D/lib on -C 0 ./nfprobe-bt walk -i $D/libc.info -n 1000 -w 0 2>&1 | tee $D/p9-bt-$n.log
fi
endtarget

echo "== P10: who a blocked thread is waiting on"
./nftarget reply -t 0 -o $D/reply.info > $D/truth-reply-$n.log 2>&1 &
sleep 1
./nfprobe server -i $D/reply.info -n 500 2>&1 | tee $D/p10-reply-$n.log
endtarget
./nftarget fsync -t 0 -o $D/fsync.info -f $D/nf.dat > /dev/null 2>&1 &
sleep 1
./nfprobe server -i $D/fsync.info -n 500 2>&1 | tee $D/p10-fsync-$n.log
endtarget
rm -f $D/nf.dat

echo "== P7: cost (internal)"
on -C $T ./nftarget spin -t 0 -o $D/spin.info > /dev/null 2>&1 &
sleep 1
on -C 0 ./nfprobe cost -i $D/spin.info > $D/p7-$n.log 2>&1
endtarget

echo "== P11: as qnxuser"
U=/data/home/qnxuser/nf
mkdir -p $U && cp nftarget nfprobe ntoflame-agent $U/ && chown -R qnxuser $U
./nftarget sleep -t 120 -o $D/rootsleep.info > /dev/null 2>&1 &
sleep 1
RP=$(head -1 $D/rootsleep.info | awk '{print $2}')
cat > $U/p11.sh <<EOF
cd $U || exit 1
id
./nftarget spin -t 0 -o $U/spin.info > /dev/null 2>&1 &
sleep 1
echo "-- own process";               ./nfprobe basic -i $U/spin.info 2>&1
echo "-- root's pid 1";              ./nfprobe basic -p 1 2>&1
echo "-- root's nftarget";           ./nfprobe basic -p $RP 2>&1
echo "-- agent on root's nftarget";  ./ntoflame-agent -p $RP -d 1 -o $U/x.nfl 2>&1; echo "agent exit status: \$?"
echo "-- agent on own process";      ./ntoflame-agent -p \$(head -1 $U/spin.info | awk '{print \$2}') -d 2 -o $U/own.nfl 2>&1; echo "agent exit status: \$?"
slay -f nftarget >/dev/null 2>&1
EOF
chown qnxuser $U/p11.sh
su - qnxuser -c "sh $U/p11.sh" 2>&1 | tee $D/p11-$n.log
endtarget
echo "== done"
GUEST

"${SSH[@]}" "sh $rdir/probes.sh $rdir $ncpu" || exit 1

mkdir -p "$out" evidence/raw
rm -f "$out"/*-"$n".log "$out"/*-"$n".csv
"${SSH[@]}" "cd $rdir && tar cf - *.log *.csv" | tar xf - -C "$out" || exit 1
mv "$out/p7-$n.log" evidence/raw/
# Per-sample cost is internal too (docs/design.md section 9).
sed -i -e '/cost_us_per_sample/d' -e 's/ cost_us=[0-9.]* (INTERNAL)/ cost_us=[kept local]/' "$out"/*-"$n".log
{
  "${SSH[@]}" "uname -a; pidin info"
  echo "host: $(qemu-system-x86_64 --version 2>/dev/null | head -1); kernel $(uname -r)"
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "repo: $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- probes target || echo ' plus uncommitted changes')"
} > "$out/guest-info-$n.txt"
addr=$(sed -n 's/.*addr2line -f -e nftarget \(0x[0-9a-f]*\).*/\1/p' "$out/p1-4-$n.log" | head -1)
if [ -n "$addr" ] && command -v ntox86_64-addr2line >/dev/null; then
  { echo "\$ ntox86_64-addr2line -f -e build/qnx/nftarget $addr"; ntox86_64-addr2line -f -e build/qnx/nftarget "$addr"; } > "$out/p4-addr2line-$n.txt"
fi
echo
grep -H RESULT "$out"/*-"$n".log | sed "s|^$out/||"
