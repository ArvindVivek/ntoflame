# ntoflame

Sampling profiler and flame graphs for QNX 8.0 processes, from the command line.

> Status: the agent and the host pipeline are written and tested on the Mac against a
> simulated target. The QNX-only part (`target/qnx/`) is written against the documented
> procfs API but has not been compiled with qcc or run on QNX yet; that is the Windows
> phase in `docs/build-plan.md`. The `evidence/` folders fill in then.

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

## Usage on QNX

```
ntoflame record root@qnx-host -p 4711 -d 20       # 20 s; writes ntoflame-4711.nfl
ntoflame report ntoflame-4711.nfl --bin build/qnx # top functions, waits, run health
ntoflame svg    ntoflame-4711.nfl --bin build/qnx # standalone flame graph SVG
ntoflame view   ntoflame-4711.nfl --bin build/qnx # open in speedscope
ntoflame diff   before.nfl after.nfl --bin build/qnx  # what changed, beyond the noise
```

`record` copies the agent to the target over ssh the first time. `--bin` points at your
own binaries; QNX's libraries are found through `QNX_TARGET` (set by `qnxsdp-env`) or
`--sysroot`. `ntoflame --help` lists every option.

## Try it on a Mac or Linux box, no QNX needed

`make demo` runs the real sampler against a simulated target with known behavior and
writes recordings plus matching ELF files to `build/demo/`:

```
npm install
make demo
host/bin/ntoflame.ts report build/demo/spin-cpu.nfl --bin build/demo/bin
host/bin/ntoflame.ts fold   build/demo/mixed-wall.nfl --bin build/demo/bin --per-thread
host/bin/ntoflame.ts report build/demo/mixed-wall.nfl --bin build/demo/bin --html build/demo/mixed.html
host/bin/ntoflame.ts svg    build/demo/fsync-wall.nfl --bin build/demo/bin
host/bin/ntoflame.ts view   build/demo/fsync-wall.nfl --bin build/demo/bin --no-open
host/bin/ntoflame.ts diff   build/demo/spin-wall.nfl build/demo/spin-wall-seed2.nfl --bin build/demo/bin
host/bin/ntoflame.ts explain build/demo/spin-cpu.nfl --bin build/demo/bin
```

The simulated `spin` program spends 70% of its time in `spin_a`, and the report says so
with a 95% range. `mixed-wall` and `fsync-wall` show the wait leaves:
`[REPLY: waiting on fs-sim]` under `MsgSend` and under `fsync`. The two spin runs differ
only in the tick seed, so `diff` finds no clear change. `explain` uses recorded replies
by default, so with no recorded reply for this input it says how to ask the model live
(`ANTHROPIC_API_KEY` plus `--live`).

## How it works

A small C agent on the target reads each thread's status, registers and a window of its
stack with documented procfs calls (`DCMD_PROC_TIDSTATUS`, `DCMD_PROC_GETGREG`, a `pread`
of `/proc/<pid>/as`), walks the frame pointers, and writes raw addresses to a compact
binary file. The host side (TypeScript on Node) maps addresses to function names from the
ELF files in your SDP sysroot and writes folded stacks, speedscope JSON, an SVG flame
graph or a single-file HTML report. Details: `docs/design.md`.

`ntoflame explain` sends the text report (never binaries or source) to Claude and prints
suggestions. Each suggestion must name a function in the profile with its real share;
the rest are listed as left out, with the reason.

## Where to look

| You want | Look at |
|---|---|
| The picture | `evidence/demo/` (SQLite's own benchmark on QNX 8.0) |
| Proof it is accurate | `evidence/accuracy/` (planted workloads with known answers, 1 and 2 CPUs) |
| Proof the approach works on QNX | `evidence/probes/` and `docs/qnx-probes.md` |
| Design and every QNX API used | `docs/design.md` |
| Build and test | `make test` (Mac or Linux, no QNX SDK); `make qnx` with SDP 8.0 |

## Build and test

```
npm install
make test            # C unit tests, QNX syntax check, host tests, typecheck
make demo            # simulated recordings in build/demo/
scripts/fetch-sources.sh && make sqlite   # SQLite's speedtest1, the demo workload
make qnx             # cross-build for QNX 8.0 x86_64 (needs qnxsdp-env loaded)
make qnx-sqlite      # speedtest1 for QNX
```

## VS Code

ntoflame has no extension; a task is enough. Put this in `.vscode/tasks.json` to open the
newest recording in speedscope (Terminal > Run Task > ntoflame: view newest):

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "ntoflame: view newest",
      "type": "shell",
      "command": "host/bin/ntoflame.ts view \"$(ls -t *.nfl | head -1)\" --bin build/qnx",
      "problemMatcher": []
    }
  ]
}
```

## Notes

- The same author has other, separate entries in this hackathon. They share no code with
  ntoflame.
- Published results are shares within one profile, from a QNX 8.0 VMware guest. We do
  not publish QNX timings or comparisons with other systems.
- License: Apache-2.0.
