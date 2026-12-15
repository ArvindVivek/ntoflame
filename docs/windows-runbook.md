# Windows runbook

How the QNX phase of this project is run on a Windows 11 PC, step by step, with what you
should see at each step. Everything here was run as written on 2026-11-30 unless a line
says otherwise.

**The target is a QNX 8.0 guest under QEMU with KVM, inside WSL2 (Ubuntu) on Windows 11.**
KVM in WSL2 is nested under Hyper-V. There is no VMware and no QNX hardware in this
project: with Hyper-V on, VMware would not boot QNX on this PC, so the guest moved to
QEMU. Every number therefore comes from a virtual machine, and results are shares within
one profile, never timings.

Lines starting with `$` are typed in a WSL (Ubuntu) shell. Lines starting with `#` are
typed on the QNX guest over ssh. Lines starting with `>` are typed in Windows PowerShell.

## 1. Host setup (once)

1.1 In WSL: QNX Software Center with SDP 8.0 installed to `~/qnx800`, `qemu-system-x86`
10.x, `make`, `clang` or `gcc`, and Node.js 22.18 or newer from nodejs.org (Ubuntu's
packaged Node is built without TypeScript stripping and cannot run this project).
`/dev/kvm` must be writable by your user.

1.2 Load the QNX environment in every shell you build or measure from:

```
$ source ~/qnx800/qnxsdp-env.sh
$ qcc -V 2>&1 | grep x86_64
```

Expect: a list that includes `gcc_ntox86_64`.

1.3 Clone on the Linux filesystem (not under `/mnt/c`: file modes and speed both suffer
there):

```
$ git clone git@github.com:ArvindVivek/ntoflame.git ~/qnx/ntoflame
$ cd ~/qnx/ntoflame
$ npm ci
$ scripts/fetch-sources.sh
```

## 2. Build (W1, W5)

```
$ make test
$ make qnx qnx-unwind qnx-sqlite
```

Expect: `make test` ends with `C tests: 64 passed, 0 failed` and a Node summary with
0 failures (237 tests on 2026-12-01). In a fresh clone 3 of them skip: two need the
QNX-built files of step 4.3 and one needs the fetched SQLite sources. `make
test-qnx-fixtures` (step 4.3) is the same gate with nothing skipped. `make qnx` leaves `nftarget`, `nfprobe` and `ntoflame-agent` in
`build/qnx/`; `qnx-unwind` adds `nfprobe-unwind` and `nfprobe-bt`; `qnx-sqlite` adds
`speedtest1`.

## 3. Make and boot the guest (W2)

The image is a stock `mkqnximage` image with a larger data partition, since the root
filesystem is read-only and `/data` is the only place with room:

```
$ mkdir -p ~/qnx-vm/ntoflame && cd ~/qnx-vm/ntoflame
$ mkqnximage --noprompt --type=qemu --arch=x86_64 --cpu=2 --ram=1G --secure-procfs=no \
    --graphics=no --hostname=ntoflame --ssh-ident=$HOME/.ssh/id_ed25519.pub --data-size=400
$ qemu-system-x86_64 -smp 2 -enable-kvm -cpu host -m 1G \
    -drive file=output/disk-qemu,format=raw,if=ide,id=drv0 \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2301-:22 -device virtio-net-pci,netdev=net0 \
    -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-pci,rng=rng0 \
    -kernel output/ifs.bin -display none -serial file:output/console.log \
    -pidfile output/qemu.pid -daemonize
```

On this PC both steps are wrapped by `~/bin/qnx-guest.sh` from the planning repo:
`qnx-guest.sh build ntoflame --data-size=400`, then `qnx-guest.sh start ntoflame 2301`,
and `qnx-guest.sh stop ntoflame` when done. Do not pass `--secure-procfs=yes`.

A rebuilt image has a new ssh host key. Refresh it, then check the guest:

```
$ ssh-keygen -R '[127.0.0.1]:2301'; ssh-keyscan -p 2301 127.0.0.1 >> ~/.ssh/known_hosts
$ ssh -p 2301 root@127.0.0.1 'uname -a; pidin info | grep -c ^Processor'
```

Expect: `QNX ntoflame 8.0.0 ... x86pc x86_64` and `2`.

To switch the CPU count, stop the guest, run the `mkqnximage` line again with `--cpu=1`
(the `/data` partition is rebuilt, which is fine: the scripts push everything they need),
start it with `-smp 1`, and refresh the host key. `qnx-guest.sh start` reads the count
from the image options.

## 4. Probes (W3)

4.1 One script pushes the probe binaries to `/data/nf` on the guest, runs every check in
`docs/qnx-probes.md` and copies the logs back, named after the guest's CPU count:

```
$ scripts/qnx-probes.sh
$ grep -h RESULT evidence/probes/*-2cpu.log
```

Expect, at 2 vCPUs: P1 to P4 PASS; `P5 FAIL variant=nohold`, `P5 FAIL variant=hold`,
`P5 PASS variant=hold+wait`; P5 same-CPU PASS; P6 PASS with `reach_root=1.000`; P8 and P9
PASS with `reach_root=1.000` (the probe runs them with `-w 0`; see NOTES.md for why);
P10 PASS, naming `/proc/boot/devb-eide` for fsync; P11 passes on the user's own process
and is refused on root's; `P12 PASS rule=one` with `picked_the_running_thread` at 0.99 or
above. At 1 vCPU the cross-CPU P5 variants are skipped. What each result decided is in
`evidence/probes/NOTES.md`.

`scripts/qnx-unwind-check.sh` (after `make qnx-unwind qnx-nofp`) runs the two library
unwinders and the frame-pointer walker side by side, on a target with frame pointers and
on one without, and writes `evidence/probes/unwind-check-<n>cpu.txt`.
`scripts/qnx-priority-check.sh` (2 vCPUs) records spin, SQLite and two threads sharing a
CPU with the agent's priority left alone and raised, and writes
`evidence/probes/priority-2cpu.txt`. `scripts/qnx-exit-check.sh` records three targets
that exit while recorded and checks that each recording ends and each target finishes
(`evidence/probes/target-exit-<n>cpu.txt`).

The P7 cost lines are internal: the script moves them to `evidence/raw/` (gitignored) and
removes the `cost_us` fields from the copied logs.

4.2 If P5 fails only on `share_a`, read the target's `truth` line before blaming the
probe. The phases end on wall-clock deadlines, so when the PC deschedules the guest's
vCPU the delay is charged in full to the phase it lands in. `min_a_ms 7.000 min_b_ms
3.000` with a `share_a` away from 0.7000 means the target was delayed: close other
programs and run again.

4.3 The host gate with nothing skipped (M3.6). Two host tests read a QNX-built ELF file
and a recording made on QNX. Those files are not in the repo, because a QNX binary
contains QNX startup code and links QNX libc. One command makes them from source (it
needs qcc, a running guest and the network) and then runs the whole gate in a mode where
a missing file is a failure, not a skip:

```
$ make test-qnx-fixtures
```

It runs `scripts/fetch-sources.sh` (the pinned SQLite sources), `scripts/qnx-fixtures.sh`
(builds `nftarget` with qcc, records `nftarget spin` on the guest for 10 s, and puts both
in `tests/fixtures/local/`), then `NTOFLAME_REQUIRE_QNX_FIXTURES=1 make test`.

Expect: `C tests: 64 passed, 0 failed`, then `tests 239`, `pass 239`, `fail 0`,
`skipped 0`. Checked from a fresh clone (`git clone`, `npm ci`) on 2026-12-01 at commit `3022632`
with the guest running: plain `make test` gave 236 passed and 3 skipped of 239, and
`make test-qnx-fixtures` gave 239 passed and 0 skipped.

## 5. Record a process (W6)

```
$ ssh -p 2301 root@127.0.0.1 'cd /data/nf && (./nftarget spin -t 0 -o spin.info >/dev/null 2>&1 &)'
$ ssh -p 2301 root@127.0.0.1 'head -1 /data/nf/spin.info'
$ host/bin/ntoflame.ts record root@127.0.0.1 --port 2301 -p <pid> -d 10 --mode cpu -o spin.nfl
$ host/bin/ntoflame.ts report spin.nfl --bin build/qnx
$ host/bin/ntoflame.ts view spin.nfl --bin build/qnx --no-open
```

Expect: one summary line from the agent with the sample count, then a report with
`spin_a` near 70% and `spin_b` near 30%. With the SDP environment loaded, `QNX_TARGET` is
set and ntoflame finds the QNX libraries there; `--bin build/qnx` adds our own binaries.

`record` pushes a fresh copy of the agent over ssh on every run into a new mode-700
directory under `/tmp`, checks its SHA-256 against the local file before running it, and
removes the directory afterward. The check is never skipped. `record` asks the target for
the hash with `sha256sum`; the stock image does not have it, so it then asks `openssl dgst
-sha256 -r`, which the image does have; on a target with neither it reads the copy back
with `cat` and hashes it on the host. A different hash stops the run before the agent
starts. `node scripts/qnx-verify-check.ts` runs all three methods on the guest against an
unchanged copy and a changed one (`evidence/probes/agent-check.txt`).

**From Windows itself, outside WSL.** WSL2 forwards the guest's ssh port, so
`127.0.0.1:2301` is reachable from PowerShell. Windows' own OpenSSH 9.5 fails against the
QNX sshd with "Corrupted MAC on input" unless one setting is passed:

```
> node --experimental-strip-types host\bin\ntoflame.ts record root@127.0.0.1 --port 2301 `
    -i <key file> --ssh-option MACs=hmac-sha2-256-etm@openssh.com -p <pid> -d 5 -o spin.nfl
```

This was run once and worked (`evidence/host-tests/2026-11-30-windows-native-record.md`).
`--experimental-strip-types` is needed only for Node older than 22.18. The routine path is
WSL, where the key, the SDP and the guest already are, and where `make test` runs.

## 6. Accuracy and demo (W7 to W9)

```
$ scripts/qnx-accuracy.sh evidence/accuracy/2cpu 20
$ scripts/qnx-demo.sh
```

`scripts/qnx-tune.sh` runs the tune loop's two recorded sessions on the guest and writes
`evidence/tune/` (`docs/tune.md`). `scripts/qnx-explain-live.sh` measures the `explain`
suggestion (`before`, `after "--cachesize 100000"`; the one paid call, `ask`, was made once
per profile and its reply is committed, so `replay` needs no key; `docs/handoff-open-items.md`
has the commands).

Expect: `evidence/accuracy/2cpu/summary.md` with a PASS on every row, and
`evidence/demo/st1-wall.svg` with `[REPLY: waiting on devb-eide]` leaves, one of them
under `unixSync;fsync`. At 1 vCPU the output folder is `evidence/accuracy/1cpu`. Raw
`.nfl` recordings go to `evidence/raw/` (gitignored). Publish shares only.

## 7. The final measurement run, on a quiet machine

The numbers committed from 2026-12-01 (afternoon) are from this run, made with one guest and an idle
PC; the runs before it were taken while other QNX guests were building and testing on the
same PC, and were replaced. To repeat it, run this with nothing else running: no other
guests (`qnx-guest.sh status` shows only ntoflame), no builds, browser closed, on mains
power. One command does all of it:

```
$ cd ~/qnx/ntoflame && git pull && scripts/qnx-rerun-all.sh
```

It runs the host gate, builds for QNX, rebuilds the guest with 2 vCPUs and runs the
probes, the accuracy run, the demo, the unwinder, priority, integrity and exit checks, the
tune loop's recorded sessions and the `explain` suggestion again (into
`evidence/explain-rerun/`, leaving the committed live reply alone), then rebuilds the guest
with 1 vCPU for the probes and the accuracy run, and stops it. It makes no API call and
ends with `git status --short evidence`. About 40 minutes. Then:

- Read both `summary.md` files. Every row should say PASS. Each file records the commit
  and the date it was produced from.
- Copy the refreshed flame graphs to `media/` if they are to replace the ones there
  (`evidence/demo/st1-wall.svg` is `media/sqlite-qnx-wall.svg`, and so on).
- Update the numbers quoted in `README.md`, `submission/SUBMISSION.md` and
  `docs/voiceover-script.md` to the new files, keep the "dated records" listed in `evidence/README.md` as they are, and commit.

## 8. Terminal clips for the video (W10)

```
$ sudo apt install asciinema
$ video/clips/make-clips.sh
```

Expect: six `.cast` files and six `.txt` transcripts in `video/clips/`. Nothing in them is
staged: each command runs against the guest while it is recorded. The script needs a
2-vCPU guest on which `scripts/qnx-probes.sh` has run once (it leaves the test programs in
`/data/nf`). Replay one with `asciinema play video/clips/01-record-sqlite.cast`.

## 9. Things that went wrong here, and the fix

| Symptom | Cause and fix |
|---|---|
| `ssh` asks about a changed host key after a rebuild | A new image has a new key. Run the `ssh-keygen -R` and `ssh-keyscan` line in section 3. |
| `ssh qnxuser@...` with root's key is refused | The image installs the key for root only. Use `su - qnxuser -c '...'` from a root session, as `scripts/qnx-probes.sh` does for P11. |
| A shell function named `stop` is a syntax error on the guest | `stop` is an alias in QNX's `sh`. Pick another name. |
| A script on the guest reports exit status 126 for a missing command | QNX's `sh` uses 126 where others use 127. |
| An `ssh host 'cmd &'` never returns | The background process still holds the session's output. Use `ssh -n host '(cmd >/dev/null 2>&1 &)'`. |
| Windows `ssh.exe`: "Corrupted MAC on input" | Pass `-o MACs=hmac-sha2-256-etm@openssh.com` (section 5). |
| "No space left" under `/tmp` on the guest | `/tmp` lives on `/data`. Build the image with `--data-size=400`. |
| `cannot create /data/nf/speedtest1: Resource busy` | A `speedtest1` killed with `slay` was still being torn down when the next copy overwrote its file. The scripts now wait until `pidin` no longer lists it. |
| The target hangs when it ends while being recorded (thread STOPPED, process flag `_NTO_PF_TERMING`) | QNX debug-stops a terminating process that another process has open until it lets go. Fixed in the agent (it reports the target gone and closes its descriptors); `scripts/qnx-exit-check.sh` checks it. Older agents: kill the agent. |

Boot the raw disk file, not `disk-qemu.vmdk`. QEMU's vmdk driver appends a `parentCID=` line to the 512-byte
descriptor at every start; after about 19 starts the extent line is cut off and the guest boots with no disk
("cannot mount /boot, /system, /data"). The disk data is untouched. Found and verified on 2026-12-01 (budgetd,
`evidence/defects/io_sock_core_on_shutdown.txt`).
