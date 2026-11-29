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

## Build on the Windows host (QNX SDP 8.0)

From the repo root, in a shell where the SDP environment script has run, `make qnx` builds
`build/qnx/ntoflame-agent` (with `nftarget` and `nfprobe`). `ntoflame record` copies the
agent to the guest the first time; `--agent` and `--remote-agent` override the paths.

## Not yet confirmed on QNX

This code has not been compiled with qcc. These points come from reading the QNX docs, not
from real headers, so W1 and the probes check each one. Fix the code if a probe disagrees.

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
                   [--hold auto|always|never] [--tid TID ...] [--seed N]

Defaults: 499 samples per second for 10 s, written to `/tmp/ntoflame.nfl`, wall mode,
`--hold auto`. `-d 0` records until Ctrl-C or the target exits; `-o -` writes to a pipe.
One line of run stats goes to stderr at the end.

- Run as root or as the target's user. Holding threads needs the `PROCMGR_AID_XPROCESS_DEBUG`
  ability; reading the target's memory needs `PROCMGR_AID_XPROCESS_MEM_READ`.
- Only one process may have the target's `ctl` open for writing. If a debugger has it, the
  agent warns and samples without holds. `--hold never` never asks for write access.
- Exit codes: 0 recording complete (time limit, signal, or target exit), 1 recording failed,
  2 bad command line, 3 could not attach.
