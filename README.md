# ntoflame

Sampling profiler and flame graphs for QNX 8.0 processes, from the command line.

[Demo video](https://youtu.be/_sBCNh_SObM) (under 3 minutes) · [Devpost page](https://devpost.com/software/ntoflame-flame-graphs-for-qnx-8-0)

> Status (2026-12-01): it runs on QNX 8.0. The agent was built with qcc from SDP 8.0 and
> every result below was recorded on a QNX 8.0.0 x86_64 guest (QEMU with KVM, inside
> WSL2 on Windows 11). The numbers are from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V)); the files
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
That is a virtual machine, so these are shares of samples with 95% ranges, not timings. These runs were made on 2026-12-01 with one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V): nothing else was running on the PC.

| Question | Answer | File |
|---|---|---|
| A program that spends exactly 70% of its time in `spin_a`: what does ntoflame say? | 70.0% (69.1 to 70.9; 6,929 of 9,896 samples) on 2 vCPUs; 70.6% (69.7 to 71.5; 7,045 of 9,976) on 1 vCPU | `evidence/accuracy/2cpu/summary.md`, `1cpu/summary.md` |
| A thread waiting on a reply from a server thread: is it labeled? | 9,963 of 9,971 samples (99.9%) say `[REPLY: waiting on nftarget]` | `evidence/accuracy/2cpu/summary.md` |
| A thread in `fsync()`: does the label name the filesystem server? | 9,930 of 9,965 samples (99.6%) say `[REPLY: waiting on devb-eide]` | same |
| Do stacks out of libc's mutex code reach the thread's entry function? | 19,940 of 19,940, none cut short | same |
| Two threads that never block share one CPU: how much of the time does each show as running? | 50.0% on 1 vCPU against 49.2% from the threads' own CPU clocks (per thread 49.9% and 50.1% against 49.1% and 49.3%); 49.6% against 49.2% on 2 vCPUs | `evidence/accuracy/1cpu/summary.md`, `2cpu/summary.md` |
| SQLite's `speedtest1`: where does the time go? | RUNNING 39.1%, REPLY 35.3%, READY 24.6%; 24.0% of all samples wait on `devb-eide` and 11.3% on the process manager | `evidence/demo/st1-wall.report.txt`, `st1-wall.folded.txt` |
| Does `ntoflame explain` find something worth fixing, and does applying it help? | One live call on SQLite's whole-run profile (made on 2026-11-30): suggestion 1 was a larger page cache. Applied as `--cachesize 100000` and measured on the quiet machine, 13 before-and-after pairs of the whole run (4 on 2026-12-01, 9 on 2026-12-02): 38,364 to 40,670 samples before, and 14,544 to 16,175 after in 11 pairs (59.7% to 62.1% fewer, 62.0% in the nine repeated on 2026-12-02) and 24,725 and 25,900 in the 2 slow pairs of 2026-12-01 (39% and 35% fewer); `getPageNormal` on the stack in 61.5% to 63.3% of samples before, 0.3% to 0.6% after (first pair: 63.3% to 0.3%, change -63.0 points, range -63.4 to -62.5). The two slow runs differ from the others only in 9,000 to 10,000 more samples waiting on `devb-eide` (the guest's virtual disk, a file on the host): the samples that do not wait on the disk are 10,265 to 10,672 in all four pairs of 2026-12-01 and 40.5% to 43.0% fewer than before in all 13 pairs; the stall could not be brought back in 69 further runs (profiler, host disk load, host CPU load, boot path, fragmentation tested), see `evidence/defects/after_bimodal_root_cause.txt` | `evidence/explain-rerun*/`, `evidence/defects/` (the repeats and the cause), `evidence/explain/` (the live reply) |
| Is a running thread's instruction pointer fresh when read from another CPU? | No: agreement with a live reference was 0.797 with no pause, 0.823 with a pause, 0.999 with a pause plus a wait until the thread has stopped. The agent does the last. | `evidence/probes/p5-*-2cpu.log` |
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
  against 49.2% from their own CPU clocks. With three threads of equal priority sharing the CPU the running share measured 33.3%
  against 32.9% from their own clocks on one vCPU (32.9% against 32.8% on two; there one of
  the three threads was 4.4 points off its own clock's share). More than three threads have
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
| The demo video | one continuous screen recording on the QNX 8.0 guest, `video/footage/take.mp4`, cut by `video/` (`video/README.md`); shot list `docs/video-script.md`, narration `docs/voiceover-script.md`, stills in `media/screenshots/` |

## Build and test

- **QNX version:** QNX SDP 8.0 (QNX OS 8.0.0).
- **Target:** a QNX 8.0 x86_64 guest under QEMU 10.2.1 with KVM, built with the SDP's
  `mkqnximage` (`--secure-procfs=no`, 1 or 2 CPUs, 1 GB of RAM), inside WSL2 on
  Windows 11. No hardware. Only x86_64 has been run.
- **Toolchain:** `qcc -Vgcc_ntox86_64` (gcc 12.2) from the Linux-host SDP 8.0, here in
  WSL2. The host side needs Node 22.18 or newer (it runs the TypeScript directly) and npm;
  the host gate also needs `cc` and `make`, but no QNX SDK.

```
npm install
make test                      # host gate on macOS or Linux: C unit tests, QNX syntax check, host tests, typecheck
make demo                      # simulated recordings in build/demo/
. ~/qnx800/qnxsdp-env.sh       # then, on a machine with QNX SDP 8.0:
scripts/fetch-sources.sh       # SQLite's sources, for the demo workload
make qnx                       # build/qnx/ntoflame-agent, nftarget and nfprobe for QNX 8.0 x86_64
make qnx-sqlite                # build/qnx/speedtest1
```

On the target, there is nothing to install: `record` copies the agent over ssh, checks
its SHA-256, runs it and removes it. From the host, with the guest's ssh on port 2301:

```
host/bin/ntoflame.ts record root@127.0.0.1 --port 2301 -p <pid> -d 10 -o run.nfl
host/bin/ntoflame.ts report run.nfl --bin build/qnx
host/bin/ntoflame.ts svg    run.nfl --bin build/qnx
scripts/qnx-accuracy.sh evidence/accuracy/2cpu 20   # the known-answer runs
scripts/qnx-demo.sh                                 # SQLite's speedtest1, wall and CPU mode
```

Making and booting the guest, and every run behind `evidence/`, are step by step in
[docs/windows-runbook.md](docs/windows-runbook.md).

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
