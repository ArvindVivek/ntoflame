# Devpost submission

Answers for the qnx.devpost.com form, ready to paste. Category: **Developer Tooling**.

Two things are still open and only Arvind can close them: the two URLs under Links (the
repo is private until he makes it public, and the video is not cut yet), and the list of
his other entries. Every number below is from the development run of 2026-11-30, taken
on a busy PC; after the quiet-machine run (`docs/windows-runbook.md` section 7), update
the numbers here from the files named beside them.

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
against a simulated target (63 C tests and 226 host tests, all passing). Then a probe
program checked every assumption on a real QNX 8.0 guest before the agent was trusted.

### What we measured

Everything ran on a QNX 8.0.0 x86_64 guest under QEMU with KVM, inside WSL2 on Windows 11.
That is a virtual machine, so we publish shares within one recording and counts, never
timings. All of it is in `evidence/`.

- A test program that spends exactly 70% of its time in one function: ntoflame measured
  69.8% (95% range 68.9 to 70.7) on two virtual CPUs and 69.9% (69.0 to 70.8) on one.
- A thread that waits on a reply from a server thread: 9,968 of 9,982 samples (99.9%)
  carry the label `[REPLY: waiting on nftarget]` under the function that sent the message.
- A thread calling `fsync()` in a loop: 9,954 of 9,973 samples (99.8%) say
  `[REPLY: waiting on devb-eide]`, the disk driver.
- Two threads fighting over a mutex inside libc: all 19,950 stacks reached the thread's
  entry function, with none cut short.
- SQLite's own benchmark, `speedtest1`: on the CPU in 47.7% of samples, blocked on a reply
  in 27.6%, and in 17.4% the reply it was waiting for was the disk driver's.

(Files: `evidence/accuracy/2cpu/summary.md`, `evidence/accuracy/1cpu/summary.md`,
`evidence/demo/st1-wall.report.txt` and `st1-wall.folded.txt`.)

### Challenges

- **A running thread on another CPU cannot simply be read.** With no pause, about one
  register read in four was stale (agreement 0.753 with a live reference, 2,000 samples).
  Pausing the thread and reading at once was no better (0.816), because the pause call
  returns before the thread has left its CPU. Pausing and then waiting until the thread's
  state says it has stopped gave 0.999. The agent does that for every read.
- **Blocked threads do not stay blocked.** Recording SQLite, a thread waiting on the disk
  driver would get its reply and run on between our register read and our stack read:
  842 of 4,985 stacks came out cut short. Pausing every thread for the few microseconds
  of its read brought that to 0 of 4,983.
- **One CPU changes the rules.** On a one-CPU guest the profiler itself is the running
  thread at every sample, so the target never shows as running, and at equal priority a
  busy target kept the agent off the CPU for 96% of its ticks. The agent now raises its
  priority there and records the thread it preempted as running.
- **QNX 8.0 dropped the old libbacktrace**, and neither it nor libunwind gave us stacks of
  another process, so we wrote our own frame-pointer walker. It turned out to be enough:
  QNX's libc is built with frame pointers on x86_64, except for the short kernel-call
  stubs, which the walker handles separately.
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

A VS Code command that records and opens the flame graph in one step; DWARF unwinding for
libraries built without frame pointers; aarch64, so it can run on a Raspberry Pi 4 with
QNX 8.0; and a rerun of every measurement on real hardware.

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
uses recorded responses and makes no network calls. No live calls were made for this
submission.

## Rules checklist

- [x] Shares only; no QNX timings or comparisons with other systems anywhere.
- [x] The words "trace" or "tracing" are not used to describe ntoflame.
- [x] Never claims "QNX has no profiler".
- [x] No QNX SDK files in the repository.
- [ ] Video under 3 minutes (script: `docs/voiceover-script.md`, 417 words).
- [ ] Numbers refreshed from the quiet-machine run.
