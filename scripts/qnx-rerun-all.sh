#!/bin/bash
# Every QNX measurement in this repository, again, from a clean guest: the one
# command for the final run on a quiet machine (docs/windows-runbook.md
# section 7). It rebuilds the guest twice (2 vCPUs, then 1 vCPU), so run it
# with no other guests running (`qnx-guest.sh status`), no builds, on mains
# power. About 40 minutes. It makes no API call.
#
#   scripts/qnx-rerun-all.sh
#
# It runs: the host gate, the QNX build, the probes (P1 to P12), the accuracy
# runs at 2 and 1 vCPUs, the SQLite demo, the unwinder, priority and agent
# integrity checks, the tune loop's two recorded sessions, and the
# `explain` suggestion measured again before and after (evidence/explain-rerun/;
# the committed evidence/explain/ holds the live reply and is left alone).
# Everything lands in evidence/, so `git status --short evidence` afterwards shows
# what changed; read both summary.md files, then follow the last list in
# docs/windows-runbook.md section 7.
#
# Settings: QNX_GUEST (default ~/bin/qnx-guest.sh), GUEST_NAME (ntoflame),
# GUEST_PORT (2301), SDP (default ~/qnx800/qnxsdp-env.sh).
set -eu
QNX_GUEST="${QNX_GUEST:-$HOME/bin/qnx-guest.sh}"
name="${GUEST_NAME:-ntoflame}"; port="${GUEST_PORT:-2301}"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
# shellcheck disable=SC1090
source "${SDP:-$HOME/qnx800/qnxsdp-env.sh}" > /dev/null

step() { printf '\n==== %s\n' "$*"; }
guest() { # guest CPUS: rebuild the image with that many vCPUs and start it
  "$QNX_GUEST" stop "$name" || true
  "$QNX_GUEST" build "$name" --data-size=400 --cpu="$1"
  "$QNX_GUEST" start "$name" "$port"
  ssh-keygen -R "[127.0.0.1]:$port" > /dev/null 2>&1 || true
  ssh-keyscan -p "$port" 127.0.0.1 >> "$HOME/.ssh/known_hosts" 2> /dev/null
  n=$(ssh -n -o BatchMode=yes -p "$port" root@127.0.0.1 'pidin info' | grep -c '^Processor')
  [ "$n" = "$1" ] || { echo "the guest has $n vCPUs, wanted $1" >&2; exit 1; }
}

step "host gate and QNX build"
make test
make qnx qnx-unwind qnx-nofp qnx-sqlite

step "2 vCPUs"
guest 2
scripts/qnx-probes.sh
scripts/qnx-accuracy.sh evidence/accuracy/2cpu 20
scripts/qnx-demo.sh
scripts/qnx-unwind-check.sh
scripts/qnx-priority-check.sh
node --disable-warning=ExperimentalWarning scripts/qnx-verify-check.ts
scripts/qnx-tune.sh
EXPLAIN_OUT=evidence/explain-rerun scripts/qnx-explain-live.sh before
EXPLAIN_OUT=evidence/explain-rerun scripts/qnx-explain-live.sh after "$(cat evidence/explain/applied.args)"

step "1 vCPU"
guest 1
scripts/qnx-probes.sh
scripts/qnx-accuracy.sh evidence/accuracy/1cpu 20

"$QNX_GUEST" stop "$name"
step "done"
git status --short evidence
