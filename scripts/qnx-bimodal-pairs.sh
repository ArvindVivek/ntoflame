#!/bin/bash
# The explain flow itself, repeated: `before` then `after "--cachesize 100000"` of
# scripts/qnx-explain-live.sh, N times in a row on one running guest, no other
# work on the machine. Prints one line per pair with the sample counts.
#   scripts/qnx-bimodal-pairs.sh N [OUTFILE]
# Needs a running guest, `make qnx qnx-sqlite`, the SDP environment loaded.
set -u
n="${1:-4}"; out="${2:-/dev/stdout}"
repo=$(cd "$(dirname "$0")/.." && pwd); cd "$repo" || exit 1
for i in $(seq 1 "$n"); do
  export EXPLAIN_OUT="evidence/defects/pair-$i"
  scripts/qnx-explain-live.sh before > /dev/null 2>&1
  scripts/qnx-explain-live.sh after "--cachesize 100000" > /dev/null 2>&1
  echo "pair $i: $(tr '\n' '|' < "$EXPLAIN_OUT/summary.txt")" >> "$out"
done
echo finished >> "$out"
