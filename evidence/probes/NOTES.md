# Probe notes (Day 0, 2026-11-30)

What the probes in `docs/qnx-probes.md` found on a real QNX 8.0 guest, and what was decided
from each result. Every line below was seen by running it; nothing here is inferred unless
it says so.

## Setup

- Guest: QNX 8.0.0 x86_64 (`uname -a` in `guest-info-<n>cpu.txt`), built with `mkqnximage
  --type=qemu` (all options in `mkqnximage-options.txt`; the non-default ones are
  `--data-size=400`, `--secure-procfs=no`, the hostname and the ssh key).
- It runs under QEMU 10.2.1 with KVM, inside WSL2 (Ubuntu) on Windows 11. KVM in WSL2 is
  nested under Hyper-V. There is no VMware and no QNX hardware anywhere in this project.
- The logs here are from the quiet-machine run of 2026-12-01: one guest, idle PC, nothing else
  running (`scripts/qnx-rerun-all.sh`, `docs/windows-runbook.md` section 7). Exceptions, kept as
  dated records of fixes with the agent builds they used: `hold-modes-2cpu.txt`,
  `sink-buffer-2cpu.txt`, `priority-1cpu.txt` (2026-11-30, busy PC).
- Produced by `scripts/qnx-probes.sh`, once per CPU count. Files are named
  `<check>-<n>cpu.log`. The logs here are from one run, taken with the agent
  at commit c9b500a. The P5 agreement figures moved between runs (no hold: 0.75 to 0.81;
  hold only: 0.80 to 0.86; hold then wait: 0.999 or 1.000) and the verdicts did not. In
  the committed logs they are 0.797, 0.823 and 0.999.

## Results

| Check | 2 vCPUs | 1 vCPU | File |
|---|---|---|---|
| P1 thread list | PASS | PASS | `p1-4-*.log` |
| P2 registers | PASS | PASS | `p1-4-*.log` |
| P3 stack read and saved frames | PASS | PASS | `p1-4-*.log` |
| P4 mappings and load base | PASS, and `addr2line` on the host names `spin_a` | PASS | `p1-4-*.log`, `p4-addr2line-*.txt` |
| P5-A other CPU, no hold | **FAIL**, `phase_agree` 0.797 | cannot run | `p5-nohold-2cpu.log`, `.csv` |
| P5-B other CPU, hold only | **FAIL**, `phase_agree` 0.823 | cannot run | `p5-hold-2cpu.log`, `.csv` |
| P5-B other CPU, hold then wait until stopped | PASS, `phase_agree` 0.999, `greg_agree` 0.999 | cannot run | `p5-hold-2cpu.log` |
| P5-C same CPU, probe at higher priority | PASS, 1.000 | PASS, 1.000 | `p5-samecpu-*.log`, `.csv` |
| P6 frame-pointer walk out of libc | PASS, `reach_root` 1.000 | PASS, `reach_root` 1.000 | `p6-*.log`, `.csv` |
| P8 libunwind-nto | PASS, `reach_root` 1.000 (probe opened read-only) | PASS, 1.000 | `p8-unwind-*.log`, `unwind-check-2cpu.txt` |
| P9 libbacktrace | PASS, `reach_root` 1.000 (probe opened read-only) | PASS, 1.000 | `p9-bt-*.log`, `unwind-check-2cpu.txt` |
| P12 which thread did the probe push off the CPU | PASS, the rule picks the running thread in 1.000 of 3,000 ticks, the other in 0.000 | PASS, 1.000 and 0.000 | `p12-preempt-*.log`, `.csv` |
| P10 reply: server is our own process | PASS | PASS | `p10-reply-*.log` |
| P10 fsync: server name | `/proc/boot/devb-eide` | `/proc/boot/devb-eide` | `p10-fsync-*.log` |
| P11 as `qnxuser` | own process PASS; root's processes refused | same | `p11-*.log` |

P7 (cost per operation) is internal and stays in `evidence/raw/` (gitignored), with the
`cost_us` fields removed from the logs here (`docs/design.md` section 9).

## What each result decided

**P5: a running thread on another CPU must be stopped before it is read.** Without a hold,
one sample in four or five reports a stale instruction pointer (the phase the target says it
is in disagrees with the address read). A hold alone is not enough either: the hold devctl
returns before the thread has left its CPU, so the registers read straight after it are
still stale about as often. Holding and then polling the thread's status until it is no
longer RUNNING gives agreement of 0.999 to 1.000 over 2,000 samples, after 2 to 3 polls on
average (2.24 in the committed run, with 3 of the 2,000 waits hitting the 200 microsecond cap). The agent
does exactly that (`target/qnx/procfs.c`). On one CPU the question does not arise: the
probe cannot run while the target does.

**The default hold mode is wider than the probes alone suggested.** `docs/qnx-probes.md`
planned "hold RUNNING threads only", on the reasoning that a blocked thread cannot change.
That is true only while it stays blocked. Recording SQLite's speedtest1 showed threads
that block on the disk driver for a fraction of a millisecond, get their reply, and run on
between the agent's register read and its stack read. See `hold-modes-2cpu.txt`: with no
holds 842 of 4,985 wall-mode stacks were cut short, with RUNNING-only holds 558 of 4,986,
with every read held 0 of 4,983. `--hold auto` now holds for every fresh stack read. A
thread that stays blocked in one place is read once and then reused, so it is held once.

**P6: frame pointers are enough; no unwinder is needed.** Every stack out of libc's mutex
code reached `worker_main`. QNX's libc is built with frame pointers on x86_64 (checked by
disassembling `read`, `write`, `lseek`, `fsync` from the SDP's `libc.so.6`), except the
kernel-call stubs (`MsgSend`, `MsgSendv` and the like), which are a few instructions with
no frame. The walker's "bridge" covers those: the return address is still at `[sp]`.

**P8 and P9: both libraries work, and the agent still does not use them.** The first runs
of these probes returned 0 stacks, and the cause was the probe, not the libraries. QNX
allows one write open of a process's `/proc/<pid>/as` at a time. The probe opened it for
writing (it needs that to pause threads), and each library then tried to open it for
writing too: `unw_nto_create` failed with "Resource busy" (errno 16) and
`bt_get_backtrace` with "Invalid argument" (errno 22). With the probe opening read-only
(`nfprobe -w 0`), libunwind-nto and libbacktrace each walked 300 of 300 stacks to the
thread's entry function. `unwind-check-<n>cpu.txt` has all three cases
(`scripts/qnx-unwind-check.sh`).

Why the agent keeps its own frame-pointer walker:

- The one write open is the agent's. It needs it to pause each thread for its read (P5),
  and a library that wants the same open cannot have it at the same time.
- Neither library is on the default image: `libunwind.so` and `libbacktrace.so` had to be
  copied to the guest and found through `LD_LIBRARY_PATH`. The agent is one file with no
  dependencies beyond libc. QNX also lists every `bt_*` function as discontinued in 8.0.
- P6 passed: for code built with frame pointers, which includes QNX's libc on x86_64, the
  walker already reaches the entry function every time.

What the walker cannot do: unwind code built without frame pointers. Measured on the same
workload built with `-O2 -fomit-frame-pointer` (`make qnx-nofp`): the walker reached the thread's entry function in 0 of 300 stacks, with an average depth of 2 frames, where both
libraries reached it in 300 of 300 (they read the DWARF unwind tables in `.eh_frame`). A
program profiled with ntoflame should be built with `-fno-omit-frame-pointer`. Without it
the function that was running is still right (that comes from the instruction pointer),
but the callers above it are missing or wrong.

**P12: /proc cannot say which thread was running, but CPU time can.** `nfprobe preempt`
(in `scripts/qnx-probes.sh`) pins two threads that never block, and a higher-priority
probe, to one CPU. The target says in a shared variable which of the two it is running,
so the probe knows the answer. Over 3,000 ticks, for the READY worker, `flags`,
`tid_flags`, `syscall`, `why`, `what` and priority were the same whether it was the one
that had been running or the one waiting (3,000 against 3,000 on one vCPU, and the same on
two), so nothing in the thread's status identifies it. Each thread's CPU time (`sutime`,
in steps as small as 217 ns) does. "CPU time moved since the last tick" marks the running
thread in every tick but also marks the other one in half of them (0.499 on one vCPU, 0.500 on two), because both
ran during the interval. The rule the agent uses picks at most one: among the READY
threads whose CPU time moved, the highest priority, then the one that was not picked at the
tick before. On one vCPU it picked the running thread in 1.000 of 3,000 ticks and the
other in 0.000; on two, also 1.000 and 0.000. With three equal-priority threads (`nftarget contend3`) the rule gave 33.3% RUNNING against 32.9% from the threads' own CPU clocks on one vCPU, per thread 33.3%, 33.4% and 33.3% against 32.8%, 32.8% and 32.9%; on two vCPUs 32.9% against 32.8%, per thread 43.5%, 51.8% and 3.4% against 39.1%, 52.7% and 6.6% (up to 4.4 points off). More than three threads have not been run.

**P10: the server name works.** A thread blocked in `fsync()` is in state REPLY with
`blocked.pid` naming the disk driver, and `/proc/<pid>/exefile` gives
`/proc/boot/devb-eide`. The flame graph leaf is therefore `[REPLY: waiting on devb-eide]`.

**P11: non-root works for your own processes only.** As `qnxuser`, P1 to P4 pass on the
user's own process. Opening `/proc/<pid>/as` of a root process fails with "Operation not
permitted", and the agent exits with status 3 and a message naming the abilities that
would be needed (`PROCMGR_AID_XPROCESS_DEBUG`, `PROCMGR_AID_XPROCESS_MEM_READ`).

## Things QNX did differently from what the Mac-side code assumed

Each of these was a bug or a wrong guess found on the guest, with the commit that fixed it.

1. **gcc 12.2 from the SDP drops the frame of a leaf function even with
   `-fno-omit-frame-pointer`.** P5's frame check failed in every variant until the probe
   target forced a frame in its two spin functions (`9b28afd`). The agent does not depend
   on this: the bridge handles frameless leaves.
2. **A pthread's entry frame does not end in a zero frame pointer.** libc's
   `__thread_entry` leaves a non-zero value there, so every thread sample was flagged "cut
   short". The walker now treats a bad link within 4,096 bytes of the stack top as the end
   of the chain; the entry frame was measured 1,952 bytes below the top (`9c13a5d`).
3. **Libraries in `/proc/boot` run in place from the boot image.** Their mapping offset is
   an offset into the image, not into the ELF file (`libc.so.6` text at offset 0x2b5000),
   so libc frames did not resolve. The symbolizer now recognizes that case (`dbc84bf`).
4. **The guest has no `sha256sum`, and QNX's `sh` exits 126, not 127, for a missing
   command.** `record` hashes the local agent with SHA-256, then asks the target for the
   hash of the copy it just pushed: `sha256sum` first, then `openssl dgst -sha256 -r`,
   which the image does have (`182d6c2`, `f2f9c27`). If a target has neither, `record`
   reads the copy back with `cat` and hashes it on the host (`4de9faa`); before that
   commit it went ahead with a note. Any difference stops the run before the agent is
   started. Run on the guest for an unchanged copy and for a copy with one line added,
   through each of the three methods: `agent-check.txt` (`scripts/qnx-verify-check.ts`).
5. **Writing the recording every tick stalls behind a busy filesystem server.** Recording
   the fsync workload, the agent skipped 72.4% of its ticks; with a memory buffer in front
   of the file, 0.1% (`5e51db2`). Both agent summary lines are in
   `sink-buffer-2cpu.txt`.
6. **`stop` is an alias in QNX's `sh`**, so a shell function of that name is a syntax
   error (`b18f71b`).
7. **On one CPU, a target that never blocks starves an agent of the same priority.** The
   agent ran only when the target's time slice ended: 379 of 9,977 ticks in wall mode.
   On a one-CPU system it now raises itself one level above the target's highest thread
   (`ac9360b`, `5b8b050`). Before and after are in `priority-1cpu.txt`.
8. **The agent never sees the thread it preempted as RUNNING.** On one CPU the agent is
   the running thread at every tick, so CPU mode recorded 0 samples in 20 s. Counting
   every READY thread instead was wrong too: a thread whose timer fires on the same
   clock tick as the agent's is READY without having run, and took 15% of the samples
   (`spin_a` came out at 59.8%). The first rule that worked: a READY thread whose CPU
   time moved since the previous tick, and that last ran on the agent's CPU, was running
   (`7b13281`). It still marked both of two busy threads in half of the ticks (P12), and
   three more things were wrong in the sampler: pausing the running thread handed its CPU
   to the next one, which then also read as RUNNING (74% RUNNING where the truth was 47%);
   a paused thread went to the back of the run queue, so the agent decided who ran next
   (0.84 against 0.14 of the CPU); and the agent's timer only fired on clock ticks. Fixed
   in `target/src/sampler.c` and `target/qnx/procfs.c` (`8e38b1e`): states are taken for
   all threads before any is paused, RUNNING threads are read first, the timer is
   precise, and at most one thread is picked per tick (P12). On one vCPU, with the
   contend workload (two threads sharing the CPU), the agent measures 50.0% RUNNING against 49.2% from the threads' own CPU clocks (`accuracy/1cpu/summary.md`; 49.6% against 49.2% on two). Threads below the agent's priority are no longer paused at all
   on one CPU: they cannot run while the agent does.
9. **Raising the agent's priority on two CPUs does not help and skews the result**, so
   it is not the default there. Measured with the final sampler
   (`priority-2cpu.txt`, `scripts/qnx-priority-check.sh`): with the agent's priority left
   alone, two never-blocking workers sharing one CPU measured 49.7% RUNNING against 49.2% from their own CPU clocks, per thread 49.8% and 49.6% against 49.6% and 48.9%; with `--priority 11` 50.1% against 47.2%, and per thread 56.2% and 44.0% against 48.5% and 46.0%, up to 7.7 points off. For SQLite in wall mode one pair of runs gave RUNNING 38.5% by default and 59.4% raised; two runs of the same program differ anyway, so that pair
   alone does not say which is closer to the truth, but the contend pair does. With a free
   CPU the agent does not need the priority (`5b8b050`). Skipped ticks: the spin runs in that file skipped 0.0% (default) and 0.0% (raised, 1 of 9,982 ticks). An earlier run of the same check on a busy PC had skipped 0.4% and 13.6%, so the 13.6% was not a property of the priority; it came from the other guests that were running then. (An
   earlier version of this note quoted 1,537 of 9,980 samples and READY 21% to 38% from
   an older sampler; those runs cannot be reproduced with the current agent and are
   not used.)

Guest facts that shaped the scripts: the root filesystem is read-only, `/tmp` is a link to
`/data/var/tmp`, and `/data` is the only place with room (hence `--data-size=400`). The
image has `openssl`, `mktemp`, `tar`, `slay`, `on` and `pidin`. Logging in as `qnxuser`
with the root ssh key does not work, so P11 runs through `su - qnxuser`.
