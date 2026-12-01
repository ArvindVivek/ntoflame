# Accuracy run: accuracy/1cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 1 (target pinned with on -C 0; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T12:06:00Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: c9b500a
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 70.6% (95% range 69.7% to 71.5%; 7045 of 9976 samples). Agent: 9976 samples, 0.0% of ticks skipped, 0.8% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 100.0% (95% range 100.0% to 100.0%; 9975 of 9975 samples). Agent: 29925 samples, 0.0% of ticks skipped, 0.9% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 49.7% (95% range 49.0% to 50.4%; 9922 of 19950 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19950 of 19950 samples). Agent: 29925 samples, 0.0% of ticks skipped, 1.0% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 100.0% (95% range 99.9% to 100.0%; 9965 of 9967 samples). Agent: 19934 samples, 0.0% of ticks skipped, 0.8% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
| PASS | contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 50.0% (95% range 49.3% to 50.7%; 9976 of 19956 samples) RUNNING, the rest READY; the threads' own clocks say 49.2%. Per thread: 49.9% measured against 49.1%, 50.1% measured against 49.3%. Agent: 29934 samples, 0.0% of ticks skipped, 1.0% of one CPU, 0 stacks cut short. | `contend-wall.folded.txt` |
| PASS | contend3: RUNNING share of three threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 33.3% (95% range 32.8% to 33.9%; 9974 of 29928 samples) RUNNING, the rest READY; the threads' own clocks say 32.9%. Per thread: 33.3% measured against 32.8%, 33.4% measured against 32.8%, 33.3% measured against 32.9%. Agent: 39904 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `contend3-wall.folded.txt` |
