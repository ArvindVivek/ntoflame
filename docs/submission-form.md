# Devpost submission

Answers for the qnx.devpost.com form, ready to paste. Category: **Developer Tooling**.

Two things are still open and only Arvind can close them: the two URLs under Links (the
repo is private until he makes it public, and the video is not cut yet), and the list of
his other entries. Every number below is from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V); `scripts/qnx-rerun-all.sh`, `docs/windows-runbook.md` section 7), from the files named beside them.

## Project name

ntoflame

## Tagline (short)

Command-line sampling profiler and flame graphs for QNX 8.0 processes.

## Elevator pitch

Point ntoflame at a running QNX process and get a flame graph: where it spends CPU time,
and, for time it spends blocked, which server process it is waiting on. No rebuild, no
IDE, no kernel event log.

## About the project

### Inspiration

When a program is slow on Linux, most of us run perf and look at a flame graph without
thinking about it. On QNX the tools are different: the System Profiler records kernel
events, `pidin` shows one instant, and the Momentics IDE has an Application Profiler whose
own documentation says sampled call stacks "may not be available". We wanted the
one-command flame graph habit on QNX, built on QNX's own `/proc` interfaces, and we wanted
it to show the thing that is special about QNX: a blocked thread is usually waiting on a
message to another process, and the kernel knows which one.

### What it does

- `ntoflame record` samples every thread of a running process 499 times a second through
  `/proc/<pid>` and walks frame pointers to get full call stacks. It copies a small agent
  to the target over ssh, runs it, and brings the recording back.
- Blocked threads get a labeled leaf, such as `[REPLY: waiting on devb-eide]`, naming the
  server process they are waiting for.
- `ntoflame svg` writes a standalone flame graph, `ntoflame view` opens the profile in
  speedscope, and `ntoflame report` and `ntoflame diff` give text summaries with 95%
  ranges, so a difference is only reported when it is outside the noise.
- `ntoflame explain` can ask Claude to read the text report and suggest where to look
  first. Each suggestion must name a function in the profile with its real share, or
  ntoflame leaves it out and says why.

### How we built it

A C agent on the target (about 1,070 lines of QNX-specific code on top of a portable
core of about 2,000 lines) reads thread status, registers and one stack window per
thread per tick, using documented procfs devctls and a `pread` of `/proc/<pid>/as`. The
host side is
TypeScript on Node: an ELF symbol reader, folded-stack and speedscope writers, an SVG
flame graph writer, and the statistics. The portable core was written and tested first
against a simulated target (64 C tests and 239 host tests, all passing). Then a probe
program checked every assumption on a real QNX 8.0 guest before the agent was trusted.

### What we measured

Everything ran on a QNX 8.0.0 x86_64 guest under QEMU with KVM, inside WSL2 on Windows 11.
That is a virtual machine, so we publish shares within one recording and counts, never
timings. All of it is in `evidence/`.

- A test program that spends exactly 70% of its time in one function: ntoflame measured
  70.0% (95% range 69.1 to 70.9) on two virtual CPUs and 70.6% (69.7 to 71.5) on one.
- A thread that waits on a reply from a server thread: 9,963 of 9,971 samples (99.9%)
  carry the label `[REPLY: waiting on nftarget]` under the function that sent the message.
- A thread calling `fsync()` in a loop: 9,930 of 9,965 samples (99.6%) say
  `[REPLY: waiting on devb-eide]`, the disk driver.
- Two threads fighting over a mutex inside libc: all 19,940 stacks reached the thread's
  entry function, with none cut short.
- Two threads that never block, sharing one CPU: they were running in 50.0% of samples on
  one virtual CPU, against 49.2% by the threads' own CPU clocks.
- SQLite's own benchmark, `speedtest1`: on the CPU in 39.1% of samples, blocked on a reply
  in 35.3%, and in 24.0% the reply it was waiting for was the disk driver's.

(Files: `evidence/accuracy/2cpu/summary.md`, `evidence/accuracy/1cpu/summary.md`,
`evidence/demo/st1-wall.report.txt` and `st1-wall.folded.txt`.)

### Challenges

- **A running thread on another CPU cannot simply be read.** With no pause, about one
  register read in five was stale (agreement 0.797 with a live reference, 2,000 samples).
  Pausing the thread and reading at once was no better (0.823), because the pause call
  returns before the thread has left its CPU. Pausing and then waiting until the thread's
  state says it has stopped gave 0.999. The agent does that for every read.
- **Blocked threads do not stay blocked.** Recording SQLite, a thread waiting on the disk
  driver would get its reply and run on between our register read and our stack read:
  842 of 4,985 stacks came out cut short. Pausing every thread for the few microseconds
  of its read brought that to 0 of 4,983.
- **One CPU changes the rules.** On a one-CPU guest the profiler itself is the running
  thread at every sample, so the target never shows as running, and at equal priority a
  busy target kept the agent off the CPU for 96% of its ticks. The agent now raises its
  priority there. QNX's `/proc` shows a thread the agent pushed off the CPU exactly like
  one that was only waiting (3,000 of 3,000 ticks identical), so the agent tells them
  apart by CPU time and picks at most one thread per tick. Pausing a thread also hands its
  CPU to the next one, which had made two busy threads read 74% running where the truth
  was 47%; the agent now reads every thread's state before it pauses any. Checked against
  the threads' own CPU clocks: 50.0% against 49.2% for two threads on one CPU.
- **A profiler can hang what it profiles.** When a target exited while it was being
  recorded, the kernel stopped it at exit because the agent still had its `/proc` entry
  open, and it stayed stopped until we killed the agent. The agent now sees that state and
  lets go (`evidence/probes/target-exit-before.txt`).
- **The two QNX unwinding libraries did not fail; our probe did.** libunwind-nto and
  libbacktrace returned no stacks until we noticed that QNX allows one write open of a
  process's `/proc/<pid>/as` and our probe held it. Read-only, both walk every stack
  (300 of 300). We kept our own frame-pointer walker, because the agent needs that one
  open to pause threads and neither library is on the default image. The price is that
  code built without frame pointers is not unwound (0 of 300 stacks reach the entry
  function), so the docs say to build with `-fno-omit-frame-pointer`.
- **No QNX hardware.** VMware would not boot QNX on our PC with Hyper-V on, so the guest
  runs under QEMU with KVM inside WSL2.

### What we learned

Measure first. Three of our design decisions were wrong until the guest corrected them:
which threads need pausing, how the agent should write its output (a write per sample
stalled behind the very filesystem server we were profiling, and 72% of ticks were
skipped until we buffered in memory), and what priority the agent should run at. Each
correction is written up with before and after numbers in `evidence/probes/NOTES.md`.
We also learned how much QNX's message passing gives a profiler for free: the kernel
already knows who every blocked thread is waiting for.

### What's next

A VS Code command that records and opens the flame graph in one step; unwinding for code
built without frame pointers (both libraries work on QNX 8.0 if the agent gave up its write
open of the process, see above); aarch64, so it can run on a Raspberry Pi 4 with QNX 8.0;
and a rerun of every measurement on real hardware.

## Built with

C, TypeScript, Node.js, QNX SDP 8.0, procfs, QEMU, speedscope, SQLite (demo workload),
Claude (optional `explain`).

## Try it out / Links

- Repository: https://github.com/ArvindVivek/ntoflame (private until Arvind makes it
  public; confirm the link opens in a private window before submitting)
- Video: [URL, once the video is uploaded]

## Image gallery

Upload these from `media/` (Devpost takes PNG or JPG, so open each SVG in a browser and
save a screenshot):

1. `media/sqlite-qnx-wall.svg`: SQLite on QNX, wall mode, with the `[REPLY: waiting on
   devb-eide]` leaves. Use this as the cover image.
2. `media/spin-70-30-qnx-cpu.svg`: the 70:30 test program.
3. `media/reply-qnx-wall.svg`: the reply-blocked thread and its label.
4. `media/sqlite-qnx-cpu.svg`: SQLite on QNX, CPU mode.

## Other entries by the same person

The same person also submitted other, separate projects to this hackathon in other
categories. They share no code with ntoflame. [Arvind: list their names and links.]

## AI use disclosure

Claude helped write code and docs during development. The optional `explain` command calls
Claude at run time only when the user sets an API key and passes `--live`; by default it
uses recorded responses and makes no network calls. Live calls made during development: 21 (two
`explain` calls whose replies are committed in `evidence/explain/`, and 19 in the tune
loop's reduced comparison, `evidence/tune/ablation/`). Every reply is saved, so each can
be replayed without a key.

## Rules checklist

- [x] Shares only; no QNX timings or comparisons with other systems anywhere.
- [x] The words "trace" or "tracing" are not used to describe ntoflame.
- [x] Never claims "QNX has no profiler".
- [x] No QNX SDK files in the repository.
- [ ] Video under 3 minutes (script: `docs/voiceover-script.md`, 419 words).
- [x] Numbers refreshed from the quiet-machine run (2026-12-01).
