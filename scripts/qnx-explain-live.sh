#!/bin/bash
# One `ntoflame explain --live` suggestion, applied and measured (build plan W13).
#
#   scripts/qnx-explain-live.sh before          record speedtest1 as it is (no key needed)
#   scripts/qnx-explain-live.sh ask             ONE live API call: THIS SPENDS MONEY
#                                               (needs ANTHROPIC_API_KEY; the reply is saved)
#   scripts/qnx-explain-live.sh replay          the same answer from the saved reply (no key)
#   scripts/qnx-explain-live.sh after "ARGS"    record again with the suggestion applied as
#                                               speedtest1 options ARGS, then `ntoflame diff`
#
# Everything lands in evidence/explain/: the profile the model was shown
# (before.sym.json, so `replay` works from a fresh clone), its report, the
# saved reply (replies/), the suggestions as printed (suggestions.txt), what
# was applied (applied.txt) and the before/after diff (diff.txt). Raw
# recordings go to evidence/raw/explain/ (gitignored).
#
# A suggestion is words, not a patch. Whoever runs `after` reads
# suggestions.txt, picks the first suggestion that can be tried without
# changing SQLite's source, and passes the speedtest1 options that do it.
# applied.txt records which suggestion and which options, so the choice can
# be checked. If the diff shows no change outside the noise, that is the
# result: it is reported as it is.
#
# Needs: scripts/fetch-sources.sh and `make qnx qnx-sqlite` done, the SDP
# environment loaded, a running guest. Settings: NTOFLAME_HOST, NTOFLAME_PORT,
# NTOFLAME_KEY, NTOFLAME_RDIR as in scripts/qnx-accuracy.sh; ST1_SIZE (default
# 100); EXPLAIN_SECS (upper limit of a recording, default 300: each recording
# runs until speedtest1 finishes, so before and after cover the same work); ST1_BEFORE (options of the first run,
# default none: SQLite's own defaults).
set -u
# stop speedtest1 and wait until the kernel has let go of its file (copying over a running binary fails with Resource busy)
KILL1='slay -f speedtest1 >/dev/null 2>&1; w=0; while pidin -F %N | grep -q speedtest1 && [ $w -lt 40 ]; do sleep 0.25; w=$((w+1)); done; sleep 1'
cmd="${1:-}"
host="${NTOFLAME_HOST:-root@127.0.0.1}"; port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"; rdir="${NTOFLAME_RDIR:-/data/nf}"
size="${ST1_SIZE:-100}"; secs="${EXPLAIN_SECS:-300}"; before="${ST1_BEFORE:-}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
out="${EXPLAIN_OUT:-evidence/explain}"; raw=evidence/raw/$(basename "$out")
mkdir -p "$out" "$raw"
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)

# rec NAME ARGS: a fresh speedtest1 run with ARGS, recorded in wall mode from about a second after its start until it exits.
rec() {
  local name="$1" args="$2" pid
  [ -x build/qnx/speedtest1 ] || { echo "run 'make qnx qnx-sqlite' first" >&2; return 1; }
  "${SSH[@]}" "mkdir -p $rdir; $KILL1; cat > $rdir/speedtest1 && chmod 755 $rdir/speedtest1" < build/qnx/speedtest1 || return 1
  pid=$("${SSH[@]}" "cd $rdir && rm -f st1.db st1.db-journal && (./speedtest1 --size $size $args $rdir/st1.db > /dev/null 2>&1 &); w=0; while [ \$w -lt 50 ]; do p=\$(pidin -F '%a %N' | grep speedtest1 | head -1); [ -n \"\$p\" ] && break; sleep 0.1; w=\$((w+1)); done; echo \$p" | awk '{print $1}')
  [ -n "$pid" ] || { echo "$name: speedtest1 did not start" >&2; return 1; }
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d "$secs" --mode wall \
    -o "$raw/$name.nfl" 2> "$out/$name.agent.txt" || { cat "$out/$name.agent.txt" >&2; return 1; }
  grep -q "the time limit was reached" "$out/$name.agent.txt" && echo "$name: speedtest1 was still running when the time limit came; raise EXPLAIN_SECS" >&2
  "${SSH[@]}" "$KILL1; rm -f $rdir/st1.db $rdir/st1.db-journal"
  "${NF[@]}" symbolize "$raw/$name.nfl" --bin build/qnx -o "$out/$name.sym.json" 2>/dev/null || return 1
  "${NF[@]}" report "$out/$name.sym.json" --top 15 > "$out/$name.report.txt"
  echo "speedtest1 --size $size $args" > "$out/$name.command.txt"
}

case "$cmd" in
  before)
    rec before "$before" || exit 1
    sed -n '/^What the threads were doing/,/^Threads/p' "$out/before.report.txt"
    ;;
  ask)
    [ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "ANTHROPIC_API_KEY is not set" >&2; exit 1; }
    [ -s "$out/before.sym.json" ] || { echo "run '$0 before' first" >&2; exit 1; }
    "${NF[@]}" explain "$out/before.sym.json" --live --save-reply --replies "$out/replies" > "$out/suggestions.txt" || exit 1
    cat "$out/suggestions.txt"
    ;;
  replay)
    "${NF[@]}" explain "$out/before.sym.json" --replies "$out/replies" > "$raw/replay.txt" || exit 1
    # The first line says "live" or "recorded reply"; everything after it must be the same.
    if [ -s "$out/suggestions.txt" ] && diff <(tail -n +2 "$out/suggestions.txt") <(tail -n +2 "$raw/replay.txt") > /dev/null; then
      echo "RESULT PASS the saved reply gives the same suggestions as the live call did" | tee "$out/replay.txt"
    else
      echo "RESULT FAIL the replay differs from suggestions.txt" | tee "$out/replay.txt"; exit 1
    fi
    ;;
  after)
    args="${2:-}"
    [ -n "$args" ] || { echo "usage: $0 after \"SPEEDTEST1 OPTIONS\" (the suggestion, applied)" >&2; exit 2; }
    [ -s "$raw/before.nfl" ] || { echo "run '$0 before' first" >&2; exit 1; }
    rec after "$args" || exit 1
    "${NF[@]}" diff "$raw/before.nfl" "$raw/after.nfl" --bin build/qnx > "$out/diff.txt" || exit 1
    cat "$out/diff.txt"
    "$0" summary
    ;;
  summary)
    # Samples in each whole-run recording and how many of them wait on the disk driver. Both runs
    # did the same work, so fewer samples is a shorter run (one sample is 1/499 s).
    for n in before after; do
      "${NF[@]}" fold "$raw/$n.nfl" --bin build/qnx 2>/dev/null |
        awk -v n="$n" '{ k = $NF; tot += k } /waiting on devb-eide\]/ { d += k }
          END { printf "%-6s %6d samples, %6d (%.1f%%) wait on devb-eide\n", n ":", tot, d, 100 * d / tot }'
    done | tee "$out/summary.txt"
    ;;
  *)
    sed -n '2,8p' "$0" >&2; exit 2
    ;;
esac
