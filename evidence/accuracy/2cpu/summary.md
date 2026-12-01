# Accuracy run: accuracy/2cpu

Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by
`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.

```
guest: QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64
cpus: 2 (target pinned with on -C 1; the agent is not pinned)
seconds per recording: 20
date: 2026-12-01T04:29:12Z
host: QEMU emulator version 10.2.1 (Debian 1:10.2.1+ds-1ubuntu3.3); kernel 6.6.87.2-microsoft-standard-WSL2
repo: 5b8b050
```

| Result | Rule | Measured | File |
|---|---|---|---|
| PASS | spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70% | 69.8% (95% range 68.9% to 70.7%; 6956 of 9969 samples). Agent: 9969 samples, 0.0% of ticks skipped, 1.1% of one CPU, 0 stacks cut short. | `spin-cpu.report.json` |
| PASS | reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call` | 99.9% (95% range 99.8% to 99.9%; 9968 of 9982 samples). Agent: 29946 samples, 0.0% of ticks skipped, 1.0% of one CPU, 0 stacks cut short. | `reply-wall.folded.txt` |
| PASS | libc: `[MUTEX: ...]` leaves appear under `libc_work` | 52.8% (95% range 52.1% to 53.5%; 10538 of 19950 samples) | `libc-wall.folded.txt` |
| PASS | libc: at least 95% of worker-thread samples reach `worker_main` | 100.0% (95% range 100.0% to 100.0%; 19950 of 19950 samples). Agent: 29925 samples, 0.0% of ticks skipped, 2.7% of one CPU, 0 stacks cut short. | `libc-wall.folded.txt` |
| PASS | fsync: wait leaves under `fsync_work` name the filesystem server process | `[REPLY: waiting on devb-eide]` 99.8% (95% range 99.7% to 99.9%; 9954 of 9973 samples). Agent: 19946 samples, 0.0% of ticks skipped, 0.9% of one CPU, 0 stacks cut short. | `fsync-wall.folded.txt` |
