# Accuracy run: accuracy/2cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 2 (target pinned with on -C 1; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T06:19:53Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: 0b49f08
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 70.3% (95% range 69.4% to 71.2%; 6985 of 9934 samples). Agent: 9934 samples, 0.0% of ticks skipped, 1.3% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 99.9% (95% range 99.9% to 100.0%; 9967 of 9974 samples). Agent: 29922 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 50.9% (95% range 50.2% to 51.5%; 10164 of 19988 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19988 of 19988 samples). Agent: 29982 samples, 0.0% of ticks skipped, 3.5% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.6% (95% range 99.5% to 99.7%; 9939 of 9976 samples). Agent: 19952 samples, 0.0% of ticks skipped, 1.2% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
| PASS | contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5 | 49.9% (95% range 49.2% to 50.6%; 9960 of 19958 samples) RUNNING, the rest READY; the threads' own clocks say 49.2%. Per thread: 49.8% measured against 49.3%, 50.0% measured against 49.2%. Agent: 29937 samples, 0.0% of ticks skipped, 1.5% of one CPU, 0 stacks cut short. | `contend-wall.folded.txt` |
