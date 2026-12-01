# Accuracy run: accuracy/2cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 2 (target pinned with on -C 1; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T07:26:32Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: 5178e4f plus uncommitted changes
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 69.6% (95% range 68.7% to 70.5%; 6888 of 9899 samples). Agent: 9899 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 99.9% (95% range 99.9% to 100.0%; 9982 of 9989 samples). Agent: 29967 samples, 0.0% of ticks skipped, 1.3% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 51.0% (95% range 50.3% to 51.7%; 10181 of 19960 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19960 of 19960 samples). Agent: 29940 samples, 0.0% of ticks skipped, 3.4% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.7% (95% range 99.5% to 99.8%; 9944 of 9978 samples). Agent: 19956 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
| PASS | contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 49.6% (95% range 48.9% to 50.3%; 9896 of 19962 samples) RUNNING, the rest READY; the threads' own clocks say 49.1%. Per thread: 49.5% measured against 49.5%, 49.6% measured against 48.8%. Agent: 29943 samples, 0.0% of ticks skipped, 1.5% of one CPU, 0 stacks cut short. | `contend-wall.folded.txt` |
| PASS | contend3: RUNNING share of three threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 33.1% (95% range 32.5% to 33.6%; 9899 of 29937 samples) RUNNING, the rest READY; the threads' own clocks say 32.7%. Per thread: 50.7% measured against 49.3%, 44.7% measured against 41.7%, 3.9% measured against 7.2%. Agent: 39916 samples, 0.0% of ticks skipped, 1.8% of one CPU, 0 stacks cut short. | `contend3-wall.folded.txt` |
