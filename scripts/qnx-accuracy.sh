#!/bin/bash
# Accuracy runs on a QNX 8.0 guest (docs/design.md section 6.1): the four planted
# workloads of probes/nftarget.c recorded with the real agent through
# `ntoflame record`, then graded by scripts/grade-accuracy.ts.
#
#   scripts/qnx-accuracy.sh OUTDIR [SECONDS]
#
# OUTDIR gets, per workload: the report (text and JSON), folded stacks per
# thread, an SVG, the agent's summary line and nftarget's truth line; plus
# summary.md with one PASS or FAIL line per rule. The raw .nfl files go to
# evidence/raw/ (gitignored). SECONDS is the length of each recording
# (default 20).
#
# Needs: `make qnx` done, the SDP environment loaded (QNX_TARGET, for libc
# symbols), Node 22.18+, and the guest's host key in known_hosts. Settings:
#   NTOFLAME_HOST   ssh destination        (default root@127.0.0.1)
#   NTOFLAME_PORT   ssh port               (default 2301, the QEMU forward)
#   NTOFLAME_KEY    ssh identity file      (default ~/.ssh/id_ed25519)
#   NTOFLAME_RDIR   writable dir on guest  (default /data/nf)
set -u

out="${1:-}"; secs="${2:-20}"
[ -n "$out" ] || { echo "usage: $0 OUTDIR [SECONDS]" >&2; exit 2; }
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
[ -x build/qnx/nftarget ] && [ -x build/qnx/ntoflame-agent ] || { echo "run 'make qnx' first" >&2; exit 1; }
[ -n "${QNX_TARGET:-}" ] || echo "note: QNX_TARGET is not set, so libc frames will have no names" >&2

SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
raw=evidence/raw/accuracy-$(basename "$out")
mkdir -p "$out" "$raw"

"${SSH[@]}" "mkdir -p $rdir" || { echo "cannot reach $host on port $port" >&2; exit 1; }
"${SSH[@]}" "cat > $rdir/nftarget && chmod 755 $rdir/nftarget" < build/qnx/nftarget || exit 1
ncpu=$("${SSH[@]}" "pidin info" | grep -c '^Processor')
# Two CPUs: the target is pinned to CPU 1, as in the probes. One CPU: CPU 0.
tcpu=0; [ "$ncpu" -ge 2 ] && tcpu=1
{
  echo "guest: $("${SSH[@]}" uname -a)"
  echo "cpus: $ncpu (target pinned with on -C $tcpu; the agent is not pinned)"
  echo "seconds per recording: $secs"
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "host: $(qemu-system-x86_64 --version 2>/dev/null | head -1); kernel $(uname -r)"
  echo "repo: $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- probes target host || echo ' plus uncommitted changes')"
} > "$out/setup.txt"

# one WORKLOAD MODE [nftarget options]
one() {
  local w="$1" mode="$2"; shift 2
  local name="$w-$mode"
  "${SSH[@]}" "slay -f nftarget >/dev/null 2>&1; cd $rdir && rm -f $w.info && (on -C $tcpu ./nftarget $w -t 0 -o $rdir/$w.info $* > $rdir/truth-$w.log 2>&1 &) ; sleep 1; test -s $rdir/$w.info" \
    || { echo "$name: nftarget did not start" >&2; return 1; }
  local pid; pid=$("${SSH[@]}" "head -1 $rdir/$w.info" | awk '{print $2}')
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d "$secs" --mode "$mode" \
      -o "$raw/$name.nfl" 2> "$out/$name.agent.txt" || { cat "$out/$name.agent.txt" >&2; return 1; }
  "${SSH[@]}" "slay -f nftarget >/dev/null 2>&1; sleep 1; cat $rdir/truth-$w.log" > "$out/$name.truth.txt"
  "${NF[@]}" report "$raw/$name.nfl" --bin build/qnx > "$out/$name.report.txt"
  "${NF[@]}" report "$raw/$name.nfl" --bin build/qnx --json > "$out/$name.report.json"
  "${NF[@]}" fold "$raw/$name.nfl" --bin build/qnx --per-thread -o "$out/$name.folded.txt" 2>/dev/null
  "${NF[@]}" svg "$raw/$name.nfl" --bin build/qnx --title "nftarget $w, $mode mode, $ncpu vCPU" -o "$out/$name.svg" 2>/dev/null
  echo "$name: $(grep -c . "$out/$name.folded.txt") distinct stacks"
}

one spin cpu
one spin wall
one reply wall
one libc wall
one fsync wall -f "$rdir/nf-acc.dat"
one contend wall
one contend3 wall
"${SSH[@]}" "rm -f $rdir/nf-acc.dat"

node --disable-warning=ExperimentalWarning scripts/grade-accuracy.ts "$out" | tee "$out/summary.md"
grep -q '^| FAIL' "$out/summary.md" && exit 1
exit 0
