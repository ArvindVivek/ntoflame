# QNX probes

The first thing run on the QNX guest. Two small programs settle every assumption the
design makes before any agent code is trusted:

- `probes/nftarget.c`: a target with known behavior (portable; also tested on the Mac).
- `probes/nfprobe.c`: the probe (QNX only). Each check prints one line
  `RESULT Pn PASS|FAIL|INFO ...` so the run can be graded with `grep RESULT`.

`scripts/qnx-probes.sh` runs all of them (`docs/windows-runbook.md` section 4). This file
says what each check asks, how it passes, and what we do if it fails. The results from
the QNX 8.0 guest are in `evidence/probes/NOTES.md`; the decisions actually taken are
marked below.

## The target: `nftarget`

| Mode | Behavior | Ground truth printed at exit |
|---|---|---|
| `spin` | worker loops 7 ms in `spin_a`, then 3 ms in `spin_b`; stores the phase (1 or 2) in `g_phase` | `truth spin_a_ms ... spin_b_ms ... share_a 0.7000 cycles N min_a_ms 7.000 min_b_ms 3.000` |
| `libc` | 2 threads take one mutex and do 64 `write()` calls to `/dev/null` | none; stacks must reach `worker_main` |
| `reply` | client thread `MsgSend`s to a server thread in the same process, which holds each reply 20 ms | `truth replies N` |
| `fsync` | `pwrite` 4 KiB then `fsync` in a loop | none; wait leaves must name the filesystem server |
| `sleep` | idle | none |

`-o FILE` writes the info file the probe reads: `pid`, each `thread <tid> <role>`, each
`range <function> <lo> <hi>`, the address of `g_phase`, and `ranges_ordered 1` if the
functions were laid out in source order (required for range grading; the `make qnx`
flags ensure it).

## The checks

| Check | Command (`nfprobe ...`) | Question | Pass rule |
|---|---|---|---|
| P1 | `basic -i spin.info` | Does TIDSTATUS iteration see every thread, using the next-higher-tid rule? | all info-file tids found, no error before `ESRCH` |
| P2 | `basic` | Do CURTHREAD + GETGREG return `rip/rsp/rbp` for every thread without stopping the process? | GETGREG succeeds for every thread |
| P3 | `basic` | Does a `pread` of `/proc/<pid>/as` at `rbp` give a saved frame whose return address is in executable memory? | at least one valid frame (the blocked main thread always has one) |
| P4 | `basic` | Do MAPINFO and MAPDEBUG give executable mappings, their paths, and enough to compute the PIE bias? | exec mappings with paths; `spin_a` located in one; host `addr2line` on the printed address says `spin_a` |
| P5 | `stale -i spin.info -n 2000` | Is the `ip` of a thread running on another CPU live or stale? Are GETGREG's `rip` and `rbp` live too? Does holding the thread fix it? | per variant, from at least 1000 samples: phase agreement at least 0.95 for both the TIDSTATUS `ip` and the GETGREG `rip`; the return address at `[rbp+8]` inside `worker_main` at least 0.95; `share_a` within 0.67 to 0.73 |
| P6 | `walk -i libc.info -n 1000` | Do frame-pointer walks from inside libc (`write`, mutex wait) reach `worker_main`, with and without the `[sp]` bridge? | at least 95% of stacks reach `worker_main` (either way; bridged result reported separately) |
| P7 | `cost -i spin.info` | What does each procfs operation cost? | INFO only. Internal, never published |
| P8 | `nfprobe-unwind walk -i libc.info` (use `-w 0`: the library needs the one write open of `as` for itself) | Does libunwind-nto exist in the SDP, link, and walk through libc? | INFO: availability, reach rate, cost. **Result:** 300 of 300 stacks reach `worker_main`, also for code built without frame pointers (`scripts/qnx-unwind-check.sh`) |
| P9 | `nfprobe-bt walk -i libc.info` (use `-w 0`) | Is libbacktrace still shipped in 8.0? | INFO only; we do not depend on it. **Result:** present, 300 of 300 stacks |
| P12 | `preempt` (two never-blocking threads and the probe on one CPU) | Can /proc tell the thread the probe pushed off the CPU from one that was waiting for it? | Which rule picks the running thread: only the one whose CPU time moved and that was not picked at the tick before. **Result:** /proc shows the same state for both (3,000 of 3,000 ticks); the rule picks the right one in 1.000 of ticks |
| P10 | `server -i reply.info` and `server -i fsync.info` | Does a REPLY/SEND-blocked thread name its server pid, and can we read the server's `exefile`? | reply mode: at least 90% of client samples are SEND or REPLY, all on our own pid; fsync mode: server name printed |
| P11 | `basic -p <pid>` as `qnxuser` | What can a non-root user read? | own process: P1 to P4 all pass; root's process: fails with a clear error (expected), message recorded |

P5 runs in three variants (see `docs/design.md`, section 4):

| Variant | How |
|---|---|
| A, no hold | `on -C 1 nftarget spin`, `on -C 0 nfprobe stale -m nohold` |
| B, hold | `on -C 1 nftarget spin`, `on -C 0 nfprobe stale -m hold` |
| C, same CPU | `on -C 0 nftarget spin`, `on -C 0 nfprobe stale -m nohold -P 60` |

Variant B prints two results. `hold` reads right after the hold devctl returns. `hold+wait`
first polls TIDSTATUS until the thread has left RUNNING, for at most 200 microseconds, and
prints the mean poll count and the number of timeouts. The THREADCTL page does not say the
hold has taken effect when the call returns. If `hold` fails and `hold+wait` passes, the
hold lands late, and the agent always waits (it does). Read the decision table with
`hold+wait` as P5-B. `-m both` runs all three, `-n` samples each.

Run P5 and P6 again after rebuilding the guest with 1 vCPU (variant C is then the only one
that applies).

## Decisions the probes make

| Result | Decision |
|---|---|
| P5-A passes | `--hold auto` never holds (cheapest). |
| P5-A fails, P5-B passes | `--hold auto` holds RUNNING threads only, for one register and stack read. **This is what happened**, and the demo then widened it: `--hold auto` holds every thread whose stack is read fresh, because a briefly blocked thread can resume mid-read (`evidence/probes/hold-modes-2cpu.txt`). |
| P5-A and B fail, P5-C passes | Agent warns on multi-CPU and recommends `on -C`; README says so; 1-vCPU accuracy run is the headline. |
| P6 passes without bridge | Bridge stays on as a fallback but is rarely used. **This is what happened** for libc's C code; the kernel-call stubs (`MsgSend` and the like) have no frame and do use the bridge. |
| P6 passes only with bridge | Bridge on by default; samples marked BRIDGED; report shows the share. |
| P6 fails, P8 passes | `--unwind dwarf` (libunwind-nto with our accessors, task M5.3) becomes the default for stacks that enter libc. (Not needed: P6 passed. P8 did pass once the probe stopped holding the write open itself; see NOTES.md.) |
| P10 passes | Wait leaves name servers. This is the demo's key picture. **Passed**: `[REPLY: waiting on devb-eide]`. |
| P11 | README documents the exact user and ability requirements found. **Found**: your own processes work as an ordinary user; another user's process is refused with exit status 3. |

## Stop rules

The entry stops being viable, and the plan changes the same day, if:

1. **P1 or P4 fails** (cannot list threads or mappings through procfs). Nothing else works
   without them. Re-plan: check whether the image was built with `--secure-procfs=yes`,
   rebuild without it, retest. If still failing, stop the entry.
2. **P2 and P3 both fail** (no registers and no stack memory). No stacks at all. Stop the
   entry.
3. **P5 fails in all three variants.** CPU-mode profiling is not trustworthy. Narrow the
   entry to wall-mode wait profiling (blocked threads have exact saved state), and say so
   in the README.
4. **P6 fails and P8 is unavailable.** Stacks stop at libc. Ship with truncated stacks
   clearly flagged, and make the demo use code built with frame pointers only (SQLite and
   speedtest1 are). Not a reason to stop, but the README must say it.

## What gets saved

All probe output goes to `evidence/probes/` as plain text, named
`<check>-<variant>-<vcpus>cpu.log` (for example `p5-hold-2cpu.log`), plus the raw CSV
from `-c` for P5 and P6. P7 output is saved to `evidence/raw/` (gitignored) because it is
a QNX performance measurement and is not published.
