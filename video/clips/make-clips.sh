#!/bin/bash
# Record the terminal clips for the demo video against the live QNX guest.
#
#   video/clips/make-clips.sh            record every clip
#   video/clips/make-clips.sh NAME ...   record only these
#
# Each clip becomes NAME.cast (asciinema v2, replay with `asciinema play`) and
# NAME.txt (the same session as plain text). Nothing here is staged: every
# command runs for real while it is recorded, against the guest at
# root@127.0.0.1:2301, so the numbers differ a little from run to run.
#
# Needs: asciinema, the SDP environment loaded, `make qnx qnx-sqlite` done,
# scripts/qnx-probes.sh run once (it leaves the probe binaries in /data/nf on
# the guest), and the guest's host key in known_hosts. Clip 05 needs
# evidence/raw/explain/before.nfl, which `scripts/qnx-explain-live.sh before` makes
# (gitignored: it exists in the clone that ran it).
set -u
repo=$(cd "$(dirname "$0")/../.." && pwd)
here="$repo/video/clips"
cd "$repo" || exit 1
mkdir -p build/clips

# ---- helpers used inside a recording ----------------------------------------
# -n: ssh must not hold the terminal's input, or a command that leaves a
# background process on the guest never returns.
guest() { ssh -n -o LogLevel=ERROR -o BatchMode=yes -p 2301 root@127.0.0.1 "$@"; }
ntoflame() { node --disable-warning=ExperimentalWarning "$repo/host/bin/ntoflame.ts" "$@"; }
say() { printf '\n\033[1;36m# %s\033[0m\n' "$*"; sleep 1.5; }
run() { printf '\033[1;32m$\033[0m %s\n' "$*"; sleep 0.8; eval "$*"; sleep 1.2; }
pid_of() { guest "pidin -F '%a %N'" | awk -v n="$1" '$2 ~ n {print $1; exit}'; }
G="/data/nf"

clip_01_record_sqlite() {
  say "A QNX 8.0 guest (QEMU/KVM under WSL2). 'guest' is: ssh -p 2301 root@127.0.0.1"
  run "guest uname -a"
  say "Start SQLite's own benchmark on QNX and find its pid"
  guest "slay -f speedtest1 >/dev/null 2>&1; rm -f $G/st1.db*; true"
  run "guest 'cd $G && (./speedtest1 --size 100 --cachesize 100000 st1.db >/dev/null 2>&1 &)'"
  sleep 2
  run "guest \"pidin -F '%a %N'\" | grep speedtest1"
  PID=$(pid_of speedtest1)
  say "One command: copy the agent over, sample every thread 499 times a second, copy the recording back"
  run "ntoflame record root@127.0.0.1 --port 2301 -p $PID -d 10 -o build/clips/st1.nfl"
  guest "slay -f speedtest1 >/dev/null 2>&1; rm -f $G/st1.db*"
  say "Where the time went, as shares of all samples"
  run "ntoflame report build/clips/st1.nfl --bin build/qnx --top 8 | sed -n '/^Where time goes, counting/,\$p'"
  say "The same recording as a flame graph, and for speedscope"
  run "ntoflame svg build/clips/st1.nfl --bin build/qnx -o build/clips/st1.svg"
  run "ntoflame view build/clips/st1.nfl --bin build/qnx --no-open -o build/clips/st1.speedscope.json"
}

clip_02_accuracy_70_30() {
  say "A test program with a known answer: 7 ms in spin_a, then 3 ms in spin_b, forever"
  guest "slay -f nftarget >/dev/null 2>&1; true"
  run "guest 'cd $G && (on -C 1 ./nftarget spin -t 0 -o spin.info > truth.log 2>&1 &)'"
  sleep 1
  PID=$(guest "head -1 $G/spin.info" | awk '{print $2}')
  run "ntoflame record root@127.0.0.1 --port 2301 -p $PID -d 10 --mode cpu -o build/clips/spin.nfl"
  run "ntoflame report build/clips/spin.nfl --bin build/qnx --top 4 | sed -n '/^Where time goes, inside/,/^Time spent/p'"
  say "What the program itself measured (its own clock, printed when it stops)"
  run "guest 'slay -f nftarget; sleep 1; cat $G/truth.log'"
}

clip_03_reply_wait() {
  say "A client thread sends a message to a server thread that holds each reply for 20 ms"
  guest "slay -f nftarget >/dev/null 2>&1; true"
  run "guest 'cd $G && (./nftarget reply -t 0 -o reply.info > /dev/null 2>&1 &)'"
  sleep 1
  PID=$(guest "head -1 $G/reply.info" | awk '{print $2}')
  run "ntoflame record root@127.0.0.1 --port 2301 -p $PID -d 5 -o build/clips/reply.nfl"
  say "The blocked thread's stack ends in a leaf that names who it is waiting for"
  run "ntoflame fold build/clips/reply.nfl --bin build/qnx --per-thread | grep client_call | head -3"
  run "ntoflame report build/clips/reply.nfl --bin build/qnx --top 3 | sed -n '/^Time spent waiting/,/^Threads/p'"
  guest "slay -f nftarget >/dev/null 2>&1; true"
}

clip_04_stale_ip_probe() {
  say "Before trusting the sampler: is another CPU's instruction pointer fresh when we read it?"
  guest "slay -f nftarget >/dev/null 2>&1; true"
  run "guest 'cd $G && (on -C 1 ./nftarget spin -t 0 -o spin.info > /dev/null 2>&1 &)'"
  sleep 1
  say "Target on CPU 1, probe on CPU 0, no pause. phase_agree is how often the address matches what the target says it is doing"
  run "guest 'cd $G && on -C 0 ./nfprobe stale -i spin.info -n 2000 -m nohold' | grep -E 'RESULT P5 (PASS|FAIL)'"
  say "Now pause the thread first (hold), and then also wait until it has really stopped (hold+wait)"
  run "guest 'cd $G && on -C 0 ./nfprobe stale -i spin.info -n 2000 -m hold' | grep -E 'RESULT P5 (PASS|FAIL)'"
  guest "slay -f nftarget >/dev/null 2>&1; true"
}

clip_05_diff_one_change() {
  say "Claude read SQLite's profile and made suggestions. This is the recorded reply from the live call, played back"
  run "ntoflame explain evidence/explain/before.sym.json --replies evidence/explain/replies | sed -n '1,9p'"
  say "Apply suggestion 1: a larger page cache. One change, nothing else. Record the whole run, start to finish"
  guest "slay -f speedtest1 >/dev/null 2>&1; rm -f $G/st1.db*; true"
  run "guest 'cd $G && (./speedtest1 --size 100 --cachesize 100000 st1.db >/dev/null 2>&1 &)'"
  PID=$(pid_of speedtest1)
  run "ntoflame record root@127.0.0.1 --port 2301 -p $PID -d 300 -o build/clips/cache-large.nfl"
  guest "slay -f speedtest1 >/dev/null 2>&1; rm -f $G/st1.db*; true"
  say "diff against the first run (recorded the same way, with SQLite's default cache): only changes outside the noise"
  run "ntoflame diff evidence/raw/explain-rerun/before.nfl build/clips/cache-large.nfl --bin build/qnx | sed -n '1,6p;13,24p'"
}

clip_06_non_root() {
  say "As an ordinary user: your own process works, root's process is refused with the reason"
  guest "slay -f nftarget >/dev/null 2>&1; true"
  guest "cd $G && (./nftarget sleep -t 60 -o rootsleep.info > /dev/null 2>&1 &); sleep 1"
  RP=$(guest "head -1 $G/rootsleep.info" | awk '{print $2}')
  U=/data/home/qnxuser/nf
  run "guest \"su - qnxuser -c 'id; $U/ntoflame-agent -p $RP -d 1 -o $U/x.nfl; echo exit status \\\$?'\""
  run "guest \"su - qnxuser -c 'cd $U; (./nftarget spin -t 5 -o spin.info >/dev/null 2>&1 &); sleep 1; ./ntoflame-agent -p \\\$(head -1 $U/spin.info | cut -d\\\" \\\" -f2) -d 2 -o $U/own.nfl; echo exit status \\\$?'\""
  guest "slay -f nftarget >/dev/null 2>&1; true"
}

# ---- driver -----------------------------------------------------------------
all="01_record_sqlite 02_accuracy_70_30 03_reply_wait 04_stale_ip_probe 05_diff_one_change 06_non_root"

if [ "${1:-}" = "--play" ]; then
  "clip_$2"
  sleep 1
  exit 0
fi

command -v asciinema >/dev/null || { echo "asciinema is not installed" >&2; exit 1; }
guest true || { echo "cannot reach the guest on port 2301" >&2; exit 1; }
ssh -o LogLevel=ERROR -o BatchMode=yes -p 2301 root@127.0.0.1 "cat > $G/speedtest1 && chmod 755 $G/speedtest1" < build/qnx/speedtest1 || exit 1
for name in ${*:-$all}; do
  file="$here/${name//_/-}"
  # Clip 05 waits for two whole SQLite runs (2.5 minutes of silence): cap idle time at 3 s.
  idle=(); [ "$name" = 05_diff_one_change ] && idle=(--idle-time-limit 3)
  asciinema rec --quiet --overwrite "${idle[@]}" --cols 120 --rows 36 \
    --title "ntoflame on QNX 8.0: ${name#*_}" -c "bash '$0' --play $name" "$file.cast" < /dev/null
  # Plain text: the output events of the cast, with colors and carriage returns removed.
  node -e '
    const fs = require("fs");
    const lines = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).slice(1);
    let s = lines.map((l) => JSON.parse(l)).filter((e) => e[1] === "o").map((e) => e[2]).join("");
    s = s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n/g, "\n").replace(/\r/g, "");
    fs.writeFileSync(process.argv[2], s.replace(/^\n+/, ""));
  ' "$file.cast" "$file.txt"
  echo "$name: $(wc -l < "$file.txt") lines, $(tail -1 "$file.cast" | cut -d, -f1 | tr -d '[') s"
done
