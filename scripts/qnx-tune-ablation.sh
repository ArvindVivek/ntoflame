#!/bin/bash
# The tune loop's half-size ablation on a QNX 8.0 guest (docs/tune.md).
#
#   ANTHROPIC_API_KEY=... scripts/qnx-tune-ablation.sh [OUTDIR] [SESSIONS_PER_ARM] [EXPERIMENTS]
#                                          (default evidence/tune/ablation, 6, 8)
#
# THIS SPENDS MONEY: one API call per experiment, 96 calls at the defaults.
# Nothing else in the repo calls the API without --live.
#
# Half the sessions give the agent the ntoflame profile of the current
# version with the source (arm "profile"); the other half give it the source
# only (arm "source"). Each session starts from the unchanged demo/tally.
# Every reply is saved under OUTDIR/replies/, so any session can be played
# back without a key: node scripts/tune.ts --target qnx --replies OUTDIR/replies/NAME
#
# Needs the SDP environment loaded, `make qnx` done and a running guest.
set -u
out="${1:-evidence/tune/ablation}"; per="${2:-6}"; exps="${3:-8}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
[ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "ANTHROPIC_API_KEY is not set" >&2; exit 1; }
mkdir -p "$out"
for i in $(seq 1 "$per"); do
  for arm in profile source; do
    name="$arm-$i"
    node --disable-warning=ExperimentalWarning scripts/tune.ts --target qnx --live --arm "$arm" \
      --experiments "$exps" --seed "$i" --save-replies "$out/replies/$name" --out "$out" --name "$name" \
      > "$out/$name.console.txt" 2>&1 || echo "$name: the session stopped early (see $out/$name.console.txt)" >&2
  done
done
node --disable-warning=ExperimentalWarning scripts/tune-summary.ts "$out" profile- source- | tee "$out/summary.txt"
