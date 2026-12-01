# ntoflame

Sampling profiler and flame graphs for QNX 8.0 processes, from the command line.

> Status (2026-11-30): it runs on QNX 8.0. The agent was built with qcc from SDP 8.0 and
> every result below was recorded on a QNX 8.0.0 x86_64 guest (QEMU with KVM, inside
> WSL2 on Windows 11). The numbers are from a development run on a busy PC; the files
> in `evidence/` say exactly how each was produced.

![SQLite's speedtest1 on QNX 8.0, wall mode](media/sqlite-qnx-wall.svg)

SQLite's own benchmark on QNX 8.0, every sample of 20 seconds. The gray-blue leaves are
time spent blocked, each labeled with the process it was waiting on: here the disk
driver, `devb-eide`, and the process manager.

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

## Results on QNX 8.0

Measured on a QNX 8.0.0 x86_64 guest under QEMU 10.2.1 with KVM, inside WSL2 on Windows 11.
That is a virtual machine, so these are shares of samples with 95% ranges, not timings.

| Question | Answer | File |
|---|---|---|
| A program that spends exactly 70% of its time in `spin_a`: what does ntoflame say? | 69.6% (68.7 to 70.5; 6,888 of 9,899 samples) on 2 vCPUs; 69.9% (69.0 to 70.8; 6,964 of 9,966) on 1 vCPU | `evidence/accuracy/2cpu/summary.md`, `1cpu/summary.md` |
| A thread waiting on a reply from a server thread: is it labeled? | 9,982 of 9,989 samples (99.9%) say `[REPLY: waiting on nftarget]` | `evidence/accuracy/2cpu/summary.md` |
| A thread in `fsync()`: does the label name the filesystem server? | 9,944 of 9,978 samples (99.7%) say `[REPLY: waiting on devb-eide]` | same |
| Do stacks out of libc's mutex code reach the thread's entry function? | 19,960 of 19,960, none cut short | same |
| Two threads that never block share one CPU: how much of the time does each show as running? | 50.0% on 1 vCPU against 49.1% from the threads' own CPU clocks (per thread 50.1% and 49.9% against 49.1% and 49.1%); 49.6% against 49.1% on 2 vCPUs | `evidence/accuracy/1cpu/summary.md`, `2cpu/summary.md` |
| SQLite's `speedtest1`: where does the time go? | RUNNING 40.0%, REPLY 33.7%, READY 25.3%; 22.0% of all samples wait on `devb-eide` and 11.8% on the process manager | `evidence/demo/st1-wall.report.txt`, `st1-wall.folded.txt` |
| Does `ntoflame explain` find something worth fixing, and does applying it help? | One live call on SQLite's whole-run profile: suggestion 1 was a larger page cache. Applied as `--cachesize 100000`: 52,734 samples before and 16,076 after for the same work; samples waiting on `devb-eide` 33,389 before, 4,860 after; `getPageNormal` on the stack in 70.5% of samples before, 0.6% after (change -69.9 points, range -70.3 to -69.5). A second pair: 53,308 and 16,956 samples | `evidence/explain/`, `evidence/explain-repeat/` |
| Is a running thread's instruction pointer fresh when read from another CPU? | No: agreement with a live reference was 0.793 with no pause, 0.819 with a pause, 1.000 with a pause plus a wait until the thread has stopped. The agent does the last. | `evidence/probes/p5-*-2cpu.log` |
| Can the stack walker unwind code built without frame pointers? | No: 0 of 300 stacks reach the thread's entry function (average depth 2), against 300 of 300 with frame pointers. Build with `-fno-omit-frame-pointer`. | `evidence/probes/unwind-check-2cpu.txt` |

What the QNX guest corrected in the design, with before and after numbers, is in
`evidence/probes/NOTES.md`.

## What it needs on the target

- A QNX 8.0 x86_64 target reachable over ssh, with `/proc` not locked down
  (`mkqnximage --secure-procfs=no`, the default).
- Run it as root, or as the user who owns the process. As an ordinary user your own
  processes work; someone else's are refused with a message naming the abilities needed
  (`PROCMGR_AID_XPROCESS_DEBUG`, `PROCMGR_AID_XPROCESS_MEM_READ`).
- Each thread is paused for the few microseconds its stack is read. `--hold never` turns
  that off, at the cost of stale and cut-short stacks.
- Build the program you profile with `-fno-omit-frame-pointer`. The agent walks frame
  pointers itself because QNX's two unwinding libraries, libunwind-nto and libbacktrace,
  both work on QNX 8.0 (300 of 300 stacks each) but need the one write open of
  `/proc/<pid>/as` that the agent already holds to pause threads, and neither is on the
  default image. The cost: for code built without frame pointers the walker gets no
  further than the function that was running (0 of 300 stacks reach the entry function;
  `evidence/probes/unwind-check-2cpu.txt`). QNX's own libc is built with frame pointers.
- On a one-CPU target `/proc` shows a thread the agent pushed off the CPU exactly like one
  that was only waiting for it (probe P12), so the agent picks the running one by CPU
  time, at most one thread per tick. With two threads sharing the CPU that measured 50.0%
  against 49.1% from their own CPU clocks. With three threads of equal priority sharing the CPU the running share measured 33.3%
  against 32.8% from their own clocks on one vCPU (33.1% against 32.7% on two; there one of
  the three threads was 3.0 points off its own clock's share). More than three threads have
  not been run. Only x86_64 has been run.

## Usage on QNX

```
ntoflame record root@qnx-host -p 4711 -d 20       # 20 s; writes ntoflame-4711.nfl
ntoflame report ntoflame-4711.nfl --bin build/qnx # top functions, waits, run health
ntoflame svg    ntoflame-4711.nfl --bin build/qnx # standalone flame graph SVG
ntoflame view   ntoflame-4711.nfl --bin build/qnx # open in speedscope
ntoflame diff   before.nfl after.nfl --bin build/qnx  # what changed, beyond the noise
```

`record` copies the agent to the target over ssh on every run and removes it afterward.
`--port`, `-i` and `--ssh-option` pass through to ssh. `--bin` points at your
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
the rest are listed as left out, with the reason. It plays back a recorded reply unless
you pass `--live` and an API key; the live reply for the SQLite profile is committed, so
`scripts/qnx-explain-live.sh replay` reproduces the suggestions with no key.

The same profile can drive a tuning loop (`docs/tune.md`): an agent proposes a change to
a small program, and a harness keeps it only if it is clearly faster, prints the same
output, and touches nothing it may not.

## Where to look

| You want | Look at |
|---|---|
| The picture | `evidence/demo/` (SQLite's own benchmark on QNX 8.0) |
| Proof it is accurate | `evidence/accuracy/` (planted workloads with known answers, 1 and 2 CPUs) |
| `explain`, applied and measured | `evidence/explain/` (the live reply, the change, the before and after diff) |
| The tune loop | `docs/tune.md`, `evidence/tune/` |
| Proof the approach works on QNX | `evidence/probes/` and `docs/qnx-probes.md` |
| Design and every QNX API used | `docs/design.md` |
| Build and test | `make test` (Mac or Linux, no QNX SDK); `make qnx` with SDP 8.0 |
| How the QNX runs were done, step by step | `docs/windows-runbook.md`; `scripts/qnx-probes.sh`, `qnx-accuracy.sh`, `qnx-demo.sh` |
| Terminal recordings of the main flows on QNX | `video/clips/` (`asciinema play <file>.cast`, or read the `.txt` beside it) |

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
- Published results are shares within one profile, from a QNX 8.0 guest under QEMU with
  KVM inside WSL2 on Windows 11. We do not publish QNX timings or comparisons with other
  systems.
- License: Apache-2.0.
