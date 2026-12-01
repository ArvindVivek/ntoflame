# Accuracy run: accuracy/1cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 1 (target pinned with on -C 0; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T07:36:34Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: 5f0ec36 plus uncommitted changes
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 69.9% (95% range 69.0% to 70.8%; 6964 of 9966 samples). Agent: 9966 samples, 0.2% of ticks skipped, 1.4% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 100.0% (95% range 100.0% to 100.0%; 9978 of 9978 samples). Agent: 29934 samples, 0.0% of ticks skipped, 0.9% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 49.7% (95% range 49.0% to 50.4%; 9912 of 19942 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19942 of 19942 samples). Agent: 29913 samples, 0.0% of ticks skipped, 1.0% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.9% (95% range 99.9% to 100.0%; 9970 of 9976 samples). Agent: 19952 samples, 0.0% of ticks skipped, 0.9% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
| PASS | contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 50.0% (95% range 49.3% to 50.7%; 9971 of 19948 samples) RUNNING, the rest READY; the threads' own clocks say 49.1%. Per thread: 50.1% measured against 49.1%, 49.9% measured against 49.1%. Agent: 29922 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `contend-wall.folded.txt` |
| PASS | contend3: RUNNING share of three threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 33.3% (95% range 32.8% to 33.9%; 9979 of 29943 samples) RUNNING, the rest READY; the threads' own clocks say 32.8%. Per thread: 33.3% measured against 32.8%, 33.3% measured against 32.8%, 33.3% measured against 32.9%. Agent: 39924 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `contend3-wall.folded.txt` |
