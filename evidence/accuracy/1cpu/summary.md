# Accuracy run: accuracy/1cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 1 (target pinned with on -C 0; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T04:24:00Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: 5b8b050
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 69.9% (95% range 69.0% to 70.8%; 6980 of 9987 samples). Agent: 9987 samples, 0.0% of ticks skipped, 0.8% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 100.0% (95% range 100.0% to 100.0%; 9973 of 9973 samples). Agent: 29919 samples, 0.0% of ticks skipped, 0.8% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 49.7% (95% range 49.0% to 50.4%; 9934 of 19972 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19972 of 19972 samples). Agent: 29958 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.9% (95% range 99.9% to 100.0%; 9974 of 9980 samples). Agent: 19960 samples, 0.0% of ticks skipped, 0.8% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
