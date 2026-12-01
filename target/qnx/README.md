# target/qnx

The only directory that calls QNX APIs (docs/design.md, section 1.1).

- `procfs.c`: the real `nfl_backend`, over `/proc/PID/ctl` (devctl) and `/proc/PID/as` (pread).
- `main.c`: the `ntoflame-agent` command line; wires the backend into `target/src/sampler.c`.

Every QNX call made here must be listed, with its docs URL, in `docs/design.md` section 2.

## Check on the Mac (no QNX SDK)

A syntax check against the doc-shaped stubs in `tests/qnxstub/` (never real QNX headers).
It proves the code parses and type-checks; it does not prove the stub types match QNX.

    clang -fsyntax-only -std=gnu11 -Wall -Wextra -Werror -D__QNXNTO__ -D__X86_64__ \
      -I tests/qnxstub -I target/include target/qnx/procfs.c

Run it the same way on `target/qnx/main.c` and `probes/nfprobe.c`. Each source includes
`<sys/types.h>` before `<pthread.h>` or `<signal.h>`, so the stub `pthread_t` wins.

## Build with QNX SDP 8.0

From the repo root, in a shell where the SDP environment script has run (on this project's
PC that is WSL: `source ~/qnx800/qnxsdp-env.sh`), `make qnx` builds
`build/qnx/ntoflame-agent` (with `nftarget` and `nfprobe`). `ntoflame record` copies a
fresh agent to the guest on every run; `--agent` and `--remote-agent` override the paths.

## Assumptions, now checked on QNX 8.0

These points came from reading the QNX docs, not from real headers. All of them held when
the code was built with qcc and the probes ran on the guest (2026-11-30,
`evidence/probes/NOTES.md`); the things that did not hold are listed in that file.

| Assumption | Where it matters | Checked by |
|---|---|---|
| `pthread_t` is an integer thread id | `tests/qnxstub/`, the `--tid` filter | W1 build |
| `procfs_mapinfo` fields `vaddr`, `size`, `flags`, `offset` | module list from `DCMD_PROC_MAPINFO` | W1 build, P4 |
| x86_64 register names `rip`, `rsp`, `rbp` in `procfs_greg` | `DCMD_PROC_GETGREG` reads | W1 build, P2 |
| `DCMD_PROC_THREADCTL` data starts with the tid | hold and continue | P5 |
| CPU count comes from `_syspage_ptr->num_cpu` | the header's CPU field | W1 build |
| A thread blocked on a mutex (including muon mutexes) reports `STATE_MUTEX` | the `[MUTEX: ...]` leaf | P6 |
| Thread ids start at 1 and stay small | the `TIDSTATUS` walk | P1 |
| `EFAULT`, `EIO`, `EINVAL`, `ENXIO` or `ENOMEM` from `pread` on `as` mean an unreadable address | stack-read faults | P3 |
| `/proc/<pid>/exefile` may end in a newline (the code strips it) | the main module's name | P4 |

One choice to confirm in P3: a short `pread` keeps the bytes it got, and only a zero-byte
read counts as a fault, because the stack window can end at an unmapped page.

## Run on the guest

    ntoflame-agent -p PID [-r HZ] [-d SECS] [-o FILE] [--mode wall|cpu] [--ready]
                   [--hold auto|always|never] [--tid TID ...] [--seed N] [--priority N]

Defaults: 499 samples per second for 10 s, written to `/tmp/ntoflame.nfl`, wall mode,
`--hold auto`. `-d 0` records until Ctrl-C or the target exits; `-o -` writes to a pipe.
One line of run stats goes to stderr at the end.

- On a one-CPU system the agent raises itself one priority level above the target's highest
  thread, so a target that never blocks cannot keep it off the CPU. With more CPUs it
  leaves its priority alone and runs on a free one. `--priority N` picks a level.
- The thread the agent pushes off a CPU at a tick shows as READY, and /proc shows the
  same state for it as for a thread that was only waiting (probe P12). The agent tells
  them apart by CPU time: among the READY threads that used CPU since the last tick and
  last ran on the agent's CPU it records at most one as RUNNING (the highest priority,
  then the one not picked at the tick before). This applies always in `--mode cpu`, and
  in wall mode on one CPU or when the priority was raised. On one CPU that is the only way
  a target thread is ever seen running; measured with two threads sharing the CPU, 50.0%
  against 49.1% from their own CPU clocks. With three threads at equal priority sharing the CPU: 33.3% against 32.8% on one
  vCPU (`evidence/accuracy/1cpu/summary.md`, rule contend3); more than three have not
  been run.
- The states of all threads are read before any is paused, because pausing a thread
  hands its CPU to the next one. On one CPU, threads below the agent's priority are not
  paused at all.

- Run as root or as the target's user. Holding threads needs the `PROCMGR_AID_XPROCESS_DEBUG`
  ability; reading the target's memory needs `PROCMGR_AID_XPROCESS_MEM_READ`.
- Only one process may have the target's `ctl` open for writing. If a debugger has it, the
  agent warns and samples without holds. `--hold never` never asks for write access.
- Exit codes: 0 recording complete (time limit, signal, or target exit), 1 recording failed,
  2 bad command line, 3 could not attach.
