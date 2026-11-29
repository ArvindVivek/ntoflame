# ntoflame

Sampling profiler and flame graphs for QNX 8.0 processes, from the command line.

> Status: early. The design, the day-1 probe and the data contract are done; the agent and
> the host pipeline are being built. Nothing below the "Planned usage" heading runs yet.

Point ntoflame at a running QNX process. It samples every thread's call stack through
`/proc/<pid>` a few hundred times a second, then draws a flame graph: wide boxes are where
the time goes. Time a thread spends blocked shows up too, with a label naming what it is
waiting for. On QNX, a blocked message send says exactly which server process holds it
up, so the graph can say `[REPLY: waiting on <server>]` under the call that sent the
message.

## Where it fits

QNX already has good tools; ntoflame fills one gap between them.

| Tool | What it answers | Where it runs |
|---|---|---|
| System Profiler / `tracelogger` | Every kernel event in a time window | Kernel event trace, viewed in the Momentics IDE |
| `pidin` | What each thread is doing right now | Command line, one instant |
| Momentics Application Profiler | Where a program spends time | Inside the IDE; sampled call stacks may not be available |
| **ntoflame** | Which call stacks use the time, and who blocked threads wait on | Command line; output opens in speedscope, a browser or VS Code |

ntoflame samples; it does not trace. It never starts a kernel trace and needs no rebuild,
though code built with `-fno-omit-frame-pointer` gives complete stacks.

## Planned usage

```
ntoflame record qnx-host -p 4711 -d 20        # sample for 20 s, copy the result back
ntoflame view   run.nfl                       # open in speedscope
ntoflame svg    run.nfl                       # standalone flame graph SVG
ntoflame report run.nfl                       # top functions, wait states, run health
ntoflame diff   before.nfl after.nfl          # what changed, beyond the noise
```

## How it works

A small C agent on the target reads each thread's status, registers and a window of its
stack with documented procfs calls (`DCMD_PROC_TIDSTATUS`, `DCMD_PROC_GETGREG`, a `pread`
of `/proc/<pid>/as`), walks the frame pointers, and writes raw addresses to a compact
binary file. The host side (TypeScript on Node) maps addresses to function names from the
ELF files in your SDP sysroot and writes folded stacks, speedscope JSON or SVG. Details:
`docs/design.md`.

## For judges

| You want | Look at |
|---|---|
| The picture | `evidence/demo/` (SQLite's own benchmark on QNX 8.0) |
| Proof it is accurate | `evidence/accuracy/` (planted workloads with known answers, 1 and 2 CPUs) |
| Proof the approach works on QNX | `evidence/day1/` and `docs/day1-probes.md` |
| Design and every QNX API used | `docs/design.md` |
| Build and test | `make test` (Mac or Linux, no QNX SDK); `make qnx` with SDP 8.0 |

## Build and test

```
npm install
make test        # C smoke tests, host unit tests, typecheck; no QNX SDK needed
make qnx         # cross-build for QNX 8.0 x86_64 (needs qnxsdp-env loaded)
```

## Notes

- The same author has other, separate entries in this hackathon. They share no code with
  ntoflame.
- Published results are shares within one profile. We do not publish QNX timings or
  comparisons with other systems.
- License: Apache-2.0.
