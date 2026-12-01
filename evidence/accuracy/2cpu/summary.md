# Accuracy run: accuracy/2cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 2 (target pinned with on -C 1; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T11:53:35Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: c9b500a
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 70.0% (95% range 69.1% to 70.9%; 6929 of 9896 samples). Agent: 9896 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 99.9% (95% range 99.8% to 100.0%; 9963 of 9971 samples). Agent: 29913 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 51.1% (95% range 50.4% to 51.8%; 10189 of 19940 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19940 of 19940 samples). Agent: 29910 samples, 0.0% of ticks skipped, 3.4% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.6% (95% range 99.5% to 99.7%; 9930 of 9965 samples). Agent: 19930 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
| PASS | contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 49.6% (95% range 48.9% to 50.3%; 9891 of 19946 samples) RUNNING, the rest READY; the threads' own clocks say 49.2%. Per thread: 49.5% measured against 49.5%, 49.7% measured against 48.9%. Agent: 29919 samples, 0.0% of ticks skipped, 1.4% of one CPU, 0 stacks cut short. | `contend-wall.folded.txt` |
| PASS | contend3: RUNNING share of three threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 32.9% (95% range 32.4% to 33.5%; 9866 of 29955 samples) RUNNING, the rest READY; the threads' own clocks say 32.8%. Per thread: 43.5% measured against 39.1%, 51.8% measured against 52.7%, 3.4% measured against 6.6%. Agent: 39940 samples, 0.0% of ticks skipped, 1.8% of one CPU, 0 stacks cut short. | `contend3-wall.folded.txt` |
