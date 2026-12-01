#!/bin/bash
# Makes the two local files tests/host/qnx-elf.test.ts needs, so a fresh clone
# can run the host gate with nothing skipped:
#
#   tests/fixtures/local/nftarget   probes/nftarget.c built with qcc
#   tests/fixtures/local/spin.nfl   a 10 s CPU-mode recording of `nftarget spin`
#                                   made by the agent on the guest
#
# They are not in the repo: the binary contains QNX startup code and links QNX
# libc, and this project commits no QNX SDK material. This script rebuilds
# them from source in about 20 seconds.
#
#   scripts/qnx-fixtures.sh
#
# Needs the SDP environment loaded (qcc on PATH) and a running guest.
# Settings: NTOFLAME_HOST, NTOFLAME_PORT, NTOFLAME_KEY, NTOFLAME_RDIR as in
# scripts/qnx-accuracy.sh.
set -u
host="${NTOFLAME_HOST:-root@127.0.0.1}"
port="${NTOFLAME_PORT:-2301}"
key="${NTOFLAME_KEY:-$HOME/.ssh/id_ed25519}"
rdir="${NTOFLAME_RDIR:-/data/nf}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo" || exit 1
command -v qcc >/dev/null || { echo "qcc is not on PATH: load the SDP environment first" >&2; exit 1; }
make qnx >/dev/null || exit 1
SSH=(ssh -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=10 -p "$port" -i "$key" "$host")
NF=(node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts)
d=tests/fixtures/local
mkdir -p "$d"
cp build/qnx/nftarget "$d/nftarget" || exit 1
"${SSH[@]}" "mkdir -p $rdir/fx && cat > $rdir/fx/nftarget && chmod 755 $rdir/fx/nftarget" < build/qnx/nftarget \
  || { echo "cannot reach $host on port $port" >&2; exit 1; }
pid=$("${SSH[@]}" "cd $rdir/fx && (./nftarget spin -t 0 -o $rdir/fx/spin.info > /dev/null 2>&1 &); sleep 1; sed -n 's/^pid //p' $rdir/fx/spin.info")
[ -n "$pid" ] || { echo "nftarget did not start on the guest" >&2; exit 1; }
"${NF[@]}" record "$host" --port "$port" -i "$key" -p "$pid" -d 10 --mode cpu \
  --agent build/qnx/ntoflame-agent -o "$d/spin.nfl"
rc=$?
"${SSH[@]}" "kill $pid; rm -rf $rdir/fx" 2>/dev/null
[ $rc -eq 0 ] || { echo "the recording failed" >&2; exit 1; }
ls -l "$d"
echo "fixtures ready: NTOFLAME_REQUIRE_QNX_FIXTURES=1 make test now runs with nothing skipped"
