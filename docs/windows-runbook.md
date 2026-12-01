# Windows runbook

Exact steps for the Windows phase, in order. Each step lists what you should see. If a
step's output differs, stop and note it in `evidence/probes/NOTES.md` before going on; the
decision tables in `docs/qnx-probes.md` say what each failure means.

Every number in this project comes from a VMware guest, so results are shares within one
profile, never timings.

Lines starting with `>` are typed in a Windows command prompt. Lines starting with `$`
are typed in Git Bash started from that prompt (step 1.3), so it inherits the QNX
environment. Lines starting with `#` are typed on the QNX guest over ssh.

## 0. Before leaving the Mac

```
git -C "<repo>" bundle create ntoflame.bundle --all
```

Copy `ntoflame.bundle` to the PC (USB drive or a cloud folder you already use). The repo
has no remote on purpose.

## 1. Host setup (once)

1.1 Install: QNX Software Center with SDP 8.0 (default path `C:\Users\<you>\qnx800`),
VMware Workstation (or Player), Git for Windows (gives Git Bash and ssh), Node.js 22
LTS or newer.

1.2 Load the QNX environment:

```
> C:\Users\<you>\qnx800\qnxsdp-env.bat
> qcc -V
```

Expect: a list of targets that includes `gcc_ntox86_64`. If `qcc` is not found, the
environment script did not run; reopen the prompt.

1.3 Start Git Bash from the same prompt so it inherits `QNX_HOST` and `QNX_TARGET`:

```
> "C:\Program Files\Git\bin\bash.exe"
$ echo "$QNX_TARGET"
```

Expect: a path ending in `qnx800/target/qnx`.

1.4 Clone the bundle:

```
$ git clone /c/Users/<you>/Downloads/ntoflame.bundle ~/ntoflame
$ cd ~/ntoflame
$ git log --oneline | head -3
```

Expect: the same top commits as on the Mac.

## 2. Build the probes (W1)

```
$ make qnx
```

Expect: `build/qnx/nftarget` and `build/qnx/nfprobe`, no errors. If `make` is missing
(check `which make`; the SDP may ship one under `$QNX_HOST/usr/bin`), run the two
commands by hand:

```
$ mkdir -p build/qnx
$ qcc -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra -O1 -fno-omit-frame-pointer -fno-optimize-sibling-calls -fno-toplevel-reorder -fno-reorder-functions -o build/qnx/nftarget probes/nftarget.c
$ qcc -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra -O1 -fno-omit-frame-pointer -fno-optimize-sibling-calls -fno-toplevel-reorder -fno-reorder-functions -o build/qnx/nfprobe probes/nfprobe.c
```

Fix any compile errors in `probes/` now (they were written against the docs without a
compiler) and commit each fix.

Optional unwinder builds (P8, P9):

```
$ make qnx-unwind
```

Expect: `build/qnx/nfprobe-unwind` if libunwind-nto is in the SDP. `nfprobe-bt` failing
to link means libbacktrace is gone, which is the expected 8.0 answer; note it.

## 3. Make and boot the guest (W2)

```
> mkdir C:\qnxvm
> cd C:\qnxvm
> mkqnximage --type=vmware --hostname=qnx --ssh-ident=%USERPROFILE%\.ssh\id_ed25519.pub --run
```

(Create the key first with `ssh-keygen -t ed25519` if you have none.) Do not pass
`--secure-procfs=yes`. In VMware, set the VM to **2 processors** before the first boot
(VM settings, Processors), then boot.

```
> mkqnximage --getip
> mkqnximage --options > C:\qnxvm\options.txt
```

Expect: an IP address, for example `192.168.x.y`. Below it is called `QNX`.

```
$ ssh root@QNX uname -a
$ ssh root@QNX pidin info | head -5
```

Expect: `QNX qnx 8.0.0 ... x86_64`; `pidin info` shows 2 CPUs. Users `root`, `qnxuser`,
`user1`..`user6` have passwords equal to their names.

Copy the probes. Files go over ssh with `cat` (not scp), since the QNX image may have no sftp server:

```
$ ssh root@QNX 'cat > /tmp/nftarget && chmod 755 /tmp/nftarget' < build/qnx/nftarget
$ ssh root@QNX 'cat > /tmp/nfprobe && chmod 755 /tmp/nfprobe' < build/qnx/nfprobe
$ mkdir -p evidence/probes
$ cp C:/qnxvm/options.txt evidence/probes/mkqnximage-options.txt
```

## 4. QNX probes (W3)

Run everything below in one ssh session (`ssh root@QNX`). Save each output with `tee`.

N5. vCPU count. Variants A and B (`on -C 1` for the target, `on -C 0` for the probe)
need a guest with 2 vCPUs. The 1-vCPU runs (4.8) need the VM's processor count changed
in VMware: power the VM off, open VM Settings > Processors, set 1, and boot. To
reconfigure the VM only once, run every 2-vCPU probe (4.1 to 4.7) first, then switch to
1 vCPU once and run the 1-vCPU set (4.8).

4.1 P1 to P4 on the spin target:

```
# cd /tmp
# on -C 1 ./nftarget spin -t 0 -o /tmp/spin.info &
# on -C 0 ./nfprobe basic -i /tmp/spin.info | tee /tmp/p1-4-2cpu.log
```

Expect: `RESULT P1 PASS threads=2 ...`, `RESULT P2 PASS ...`, `RESULT P3 PASS ...`,
`RESULT P4 PASS ...`, plus a line `CHECK on host: ntox86_64-addr2line -f -e nftarget 0x...`.
Run that check on the PC:

```
$ ntox86_64-addr2line -f -e build/qnx/nftarget 0x<printed address>
```

Expect: `spin_a`.

4.2 P5, the stale-ip check, three variants (the spin target from 4.1 is still running on CPU 1):

```
# on -C 0 ./nfprobe stale -i /tmp/spin.info -n 2000 -m nohold -c /tmp/p5-nohold.csv | tee /tmp/p5-nohold-2cpu.log
# on -C 0 ./nfprobe stale -i /tmp/spin.info -n 2000 -m hold -c /tmp/p5-hold.csv | tee /tmp/p5-hold-2cpu.log
# slay nftarget
# on -C 0 ./nftarget spin -t 0 -o /tmp/spin0.info &
# on -C 0 ./nfprobe stale -i /tmp/spin0.info -n 2000 -m nohold -P 60 | tee /tmp/p5-samecpu-2cpu.log
# slay nftarget
```

Expect per variant: `RESULT P5 PASS|FAIL variant=... samples=2000 in_spin=... phase_agree=... share_a=...`.
Write down which variants pass; `docs/qnx-probes.md` turns that into the hold default.
Also check the nftarget `truth` line printed when it was slain (share_a 0.7000).

The `truth` share is the wall-clock split, and it moves when the worker is kept off the
CPU: a delay that runs past a phase deadline is charged in full to that phase (on a loaded
Linux host it ranged from 0.61 to 0.82; see `evidence/host-tests/`). A busy PC that
deschedules the guest's vCPU, or variant C where the probe preempts the target, can do the
same on QNX. So if P5 fails only on `share_a`, read the truth line before blaming the
probe: `min_a_ms 7.000 min_b_ms 3.000` with a `share_a` away from 0.7000 means the target
was delayed. Compare the probe's `share_a` with the truth line's, close other programs on
the PC, and run the variant again.

4.3 P6 (and P8), stack walks out of libc:

```
# on -C 1 ./nftarget libc -t 0 -o /tmp/libc.info &
# on -C 0 ./nfprobe walk -i /tmp/libc.info -n 1000 -c /tmp/p6.csv | tee /tmp/p6-2cpu.log
# slay nftarget
```

Expect: `RESULT P6 PASS|FAIL method=framepointer stacks=1000 reach_root=...`, an INFO
line for `+bridge`, and P8/P9 INFO lines (skipped unless built). If `nfprobe-unwind` was
built, copy it and rerun this step with it.

4.4 P10, server naming:

```
# ./nftarget reply -t 0 -o /tmp/reply.info &
# ./nfprobe server -i /tmp/reply.info -n 500 | tee /tmp/p10-reply-2cpu.log
# slay nftarget
# ./nftarget fsync -t 0 -o /tmp/fsync.info -f /tmp/nf.dat &
# ./nfprobe server -i /tmp/fsync.info -n 500 | tee /tmp/p10-fsync-2cpu.log
# slay nftarget
```

Expect: `RESULT P10 PASS mode=reply ... on_own_pid=... server=/tmp/nftarget` and, for
fsync, an INFO line naming the filesystem server (its name is what the demo will show).

4.5 P7, cost (internal, not published):

```
# on -C 1 ./nftarget spin -t 0 -o /tmp/spin.info &
# on -C 0 ./nfprobe cost -i /tmp/spin.info | tee /tmp/p7-2cpu.log
# slay nftarget
```

Expect: `RESULT P7 INFO INTERNAL-DO-NOT-PUBLISH us/op: ...`.

4.6 P11, non-root:

```
# cp /tmp/nftarget /tmp/nfprobe /home/qnxuser/ ; chown qnxuser /home/qnxuser/nf*
# exit
$ ssh qnxuser@QNX
# ~/nftarget spin -t 0 -o ~/spin.info &
# ~/nfprobe basic -i ~/spin.info | tee ~/p11-own.log
# ~/nfprobe basic -p 1 | tee ~/p11-root.log
```

Expect: `p11-own.log` P1 to P4 PASS; `p11-root.log` fails with an error naming the access
problem (that is the expected result; record the exact text).

4.7 Copy results to the PC:

```
$ ssh root@QNX 'cd /tmp && tar cf - *.log *.csv' | tar xf - -C evidence/probes
$ ssh qnxuser@QNX 'cd ~ && tar cf - p11-*.log' | tar xf - -C evidence/probes
$ mkdir -p evidence/raw
$ mv evidence/probes/p7-2cpu.log evidence/raw/
$ grep -h RESULT evidence/probes/*.log
```

4.8 Now switch once to 1 vCPU (see N5): shut the guest down, set Processors to 1, boot,
and push the probes again (the commands in section 3). Repeat 4.2 (variant C only) and
4.3, and save as `*-1cpu.log`. With one CPU there is no CPU 1, so start the target with
`on -C 0` in 4.3 as well. Then pull the new logs the same way as in 4.7.

4.9 Commit the evidence and decisions (W4):

```
$ git add evidence/probes
$ git commit -m "Record QNX probe results"
```

4.10 (N4) Copy one QNX-built `build/qnx/nftarget` ELF, and one raw agent capture once
W6 exists (section 5), to the Mac into `tests/fixtures/local/`. That folder is gitignored
and never committed, because a QNX binary links QNX libc. On the Mac,
`tests/host/qnx-elf.test.ts` then runs against these files and skips when the folder is
empty.

## 5. Build and run the agent (W5, W6)

Sections 5 and 6 use targets and commands that all exist now: `ntoflame-agent` in
`make qnx`, `host/bin/ntoflame.ts`, `make qnx-sqlite` and `scripts/fetch-sources.sh`.
They were tested on the Mac against the simulator (`make demo`), but have not been
compiled with qcc or run on QNX yet.

```
$ make qnx
$ npm ci
$ make test
$ host/bin/ntoflame.ts record root@QNX -p $(ssh root@QNX pidin -f a -P nftarget | tail -1) -d 10
$ host/bin/ntoflame.ts report ntoflame-<pid>.nfl --bin build/qnx
```

If Git Bash will not run the `.ts` file directly, use
`node --disable-warning=ExperimentalWarning host/bin/ntoflame.ts` in its place. With the
SDP environment loaded, `QNX_TARGET` is set and ntoflame finds the QNX libraries there;
`--bin build/qnx` adds our own binaries.

`ntoflame record` pushes a fresh copy of the agent over ssh on every run (default local path
`build/qnx/ntoflame-agent`) into a new mode-700 directory under `/tmp` (from `mktemp -d`, or
`mkdir -m 700` if the image has no mktemp), checks its sha256 against the local file before
running it (skipped with a note if the image has no `sha256sum`), and removes that directory
afterward, so there is no manual copy.

Expect: `make test` prints the same pass counts as on the Mac; `record` writes a
`.nfl` file and prints the sample count.

## 6. Accuracy and demo (W7 to W9)

Accuracy runs follow `docs/design.md` section 6.1; outputs go to
`evidence/accuracy/<n>cpu/`. The demo:

```
$ scripts/fetch-sources.sh
$ make qnx-sqlite
$ ssh root@QNX 'cat > /tmp/speedtest1 && chmod 755 /tmp/speedtest1' < build/qnx/speedtest1
# /tmp/speedtest1 --size 50 /tmp/st1.db &
$ host/bin/ntoflame.ts record root@QNX -p <pid> -d 20 --mode wall -o evidence/raw/st1-wall.nfl
$ host/bin/ntoflame.ts symbolize evidence/raw/st1-wall.nfl --bin build/qnx -o evidence/demo/st1-wall.sym.json
$ host/bin/ntoflame.ts svg evidence/demo/st1-wall.sym.json
$ host/bin/ntoflame.ts view evidence/demo/st1-wall.sym.json --no-open
```

Expect: a flame graph with the SQLite VDBE and B-tree code on the CPU side and a
`[REPLY: waiting on <filesystem server>]` leaf under `unixSync`. Publish shares only,
never timings.
