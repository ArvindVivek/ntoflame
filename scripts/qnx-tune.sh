#!/bin/bash
# The tune loop's replay run on a QNX 8.0 guest (build plan W11, docs/tune.md).
#
#   scripts/qnx-tune.sh [OUTDIR]        (default evidence/tune)
#
# Plays the four hand-written replies in tests/fixtures/tune/replay/ against
# demo/tally built with qcc and run on the guest: a comment-only patch, a
# patch to the frozen benchmark, a faster patch with wrong output, and the
# planted fix. Passes only if the first three are refused, each at the right
# step, and the fix is accepted. Then profiles the program before and after
# the accepted fix with the ntoflame agent, so the log shows where the time
# went and where it goes now.
#
# Needs the SDP environment loaded, `make qnx` done and a running guest.
set -u
out="${1:-evidence/tune}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
command -v qcc >/dev/null || { echo "qcc is not on PATH: load the SDP environment first" >&2; exit 1; }
[ -x build/qnx/ntoflame-agent ] || { echo "run 'make qnx' first" >&2; exit 1; }
node --disable-warning=ExperimentalWarning scripts/tune.ts --target qnx --replies tests/fixtures/tune/replay \
  --out "$out" --name replay-qnx || exit 1
want="refused/gate refused/allowlist refused/gate accepted/gate"
got=$(node -e '
  const fs = require("fs");
  const l = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").map((x) => JSON.parse(x));
  console.log(l.map((e) => e.decision + "/" + e.stage).join(" "));' "$out/replay-qnx.jsonl")
wrong=$(grep -c "output changed" "$out/replay-qnx.txt")
if [ "$got" = "$want" ] && [ "$wrong" -ge 1 ]; then
  echo "RESULT PASS the planted fix was accepted; the no-op, off-allowlist and wrong-output patches were refused" | tee -a "$out/replay-qnx.txt"
else
  echo "RESULT FAIL got: $got; wanted: $want" | tee -a "$out/replay-qnx.txt"; exit 1
fi

# The four seeded issues, one hand-written fix each, with the ntoflame profile
# of the current version recorded before every experiment (saved beside the
# log). Passes only if all four are accepted.
node --disable-warning=ExperimentalWarning scripts/tune.ts --target qnx --replies tests/fixtures/tune/seeded   --arm profile --out "$out" --name seeded-qnx || exit 1
if grep -q "^RESULT 4 experiments, 4 accepted" "$out/seeded-qnx.txt"; then
  echo "RESULT PASS each of the four seeded issues, fixed on its own, passed the gate" | tee -a "$out/seeded-qnx.txt"
else
  echo "RESULT FAIL not all four seeded fixes were accepted" | tee -a "$out/seeded-qnx.txt"; exit 1
fi

# Where the time goes before and after the accepted fix (shares only).
host="${NTOFLAME_HOST:-root@127.0.0.1}"; port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"; rdir="${NTOFLAME_RDIR:-/data/nf}/tune-prof"
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
flags=$(node -p 'JSON.parse(require("fs").readFileSync("demo/tally/frozen.json","utf8")).flags.join(" ")')
work=build/tune/profile; rm -rf "$work"; mkdir -p "$work/after" evidence/raw/tune
cp demo/tally/bench.c demo/tally/tally.h "$work/after/"; cp "$out/replay-qnx.tally.c" "$work/after/tally.c"
qcc -Vgcc_ntox86_64 $flags -o "$work/tally-before" demo/tally/bench.c demo/tally/tally.c || exit 1
qcc -Vgcc_ntox86_64 $flags -o "$work/tally-after" "$work/after/bench.c" "$work/after/tally.c" || exit 1
"${SSH[@]}" "mkdir -p $rdir"
for w in before after; do
  "${SSH[@]}" "cat > $rdir/tally-$w && chmod 755 $rdir/tally-$w" < "$work/tally-$w" || exit 1
  pid=$("${SSH[@]}" "($rdir/tally-$w --loop 14 > /dev/null 2>&1 &); sleep 1; pidin -F '%a %N' | grep tally-$w | head -1" | awk '{print $1}')
  [ -n "$pid" ] || { echo "tally-$w did not start" >&2; exit 1; }
  "${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d 10 --mode cpu \
    --agent build/qnx/ntoflame-agent -o "evidence/raw/tune/tally-$w.nfl" || exit 1
  "${SSH[@]}" "slay -f tally-$w > /dev/null 2>&1"
  "${NF[@]}" report "evidence/raw/tune/tally-$w.nfl" --bin "$work" --top 8 > "$out/profile-$w.txt" || exit 1
  "${NF[@]}" svg "evidence/raw/tune/tally-$w.nfl" --bin "$work" -o "$out/profile-$w.svg" || exit 1
done
"${NF[@]}" diff evidence/raw/tune/tally-before.nfl evidence/raw/tune/tally-after.nfl --bin "$work" > "$out/profile-diff.txt"
"${SSH[@]}" "rm -rf $rdir"
echo "profiles: $out/profile-before.txt, $out/profile-after.txt, $out/profile-diff.txt"
