# Devpost submission draft

Draft answers for the qnx.devpost.com form. Fill the bracketed items from `evidence/`
before submitting. Category: **Developer Tooling**.

## Project name

ntoflame

## Tagline (short)

Command-line sampling profiler and flame graphs for QNX 8.0 processes.

## Elevator pitch

Point ntoflame at a running QNX process and get a flame graph: where it spends CPU time,
and, for time it spends blocked, which server process it is waiting on. No rebuild, no
IDE, no kernel trace.

## About the project

### Inspiration

QNX runs in more than 275 million vehicles, and its developers still have no
command-line way to see where a process spends its time. Momentics has an Application
Profiler inside the IDE, and its own docs say sampled call stacks "may not be available".
Public code shows people writing their own samplers because a full kernel trace was too
heavy for their system. We wanted the flame graph workflow that Linux developers take for
granted, built on QNX's own `/proc` interfaces.

### What it does

- `ntoflame record` samples every thread of a running process at 499 Hz through
  `/proc/<pid>` and walks frame pointers to get full call stacks.
- Blocked threads get a labeled leaf, such as `[REPLY: waiting on <server name from evidence>]`, because on
  QNX a blocked message send tells you exactly which process you are waiting for.
- `ntoflame view` opens the profile in speedscope; `ntoflame svg` writes a standalone
  flame graph; `ntoflame report` and `ntoflame diff` give text summaries with
  confidence intervals.
- `ntoflame explain` asks Claude to read the report and suggest where to look first.
  Each suggestion must name a function in the profile with its real share, or ntoflame
  leaves it out and says why.

### How we built it

A small C agent on the target (about [N] lines) reads thread status, registers and one
stack window per thread per tick using documented procfs devctls. The host side is
TypeScript on Node: an ELF symbol reader, the folded-stack and speedscope writers, an
SVG flame graph writer, and the statistics. Before trusting the agent, a probe program
checked every assumption on the real guest, including whether the instruction
pointer of a thread running on another CPU is live or stale ([result]).

### Accuracy

All runs are in a QNX 8.0 VMware guest, so every number below is from a virtual machine.
Planted workloads with known answers, at 1 and 2 virtual CPUs: [70:30 split measured as
X and Y], [REPLY-blocked share], [stack completeness]. Every number is in `evidence/`.

### Challenges

- Sampling a thread on another CPU without stopping it, and proving the result is fresh.
- QNX 8.0 discontinued the old libbacktrace library, so we wrote our own frame-pointer
  walker with strict checks. libunwind-nto stays an option if the probes show
  frameless libc code losing callers.
- Doing it with no QNX hardware: everything ran in the QNX 8.0 VMware guest.

### What we learned

[Fill in from the probe results.]

### What's next

A VS Code command that records and opens the flame graph in one step; DWARF unwinding for
libraries built without frame pointers; aarch64.

## Built with

C, TypeScript, Node.js, QNX SDP 8.0, procfs, speedscope, SQLite (demo workload), Claude
(optional `explain`).

## Links

- Repository: [URL]
- Video: [URL]

## Other entries by the same person

The same person also submitted other, separate projects to this hackathon in other
categories. They share no code with ntoflame. [List names and links.]

## AI use disclosure

Claude helped write code and docs during development. The optional `explain` command calls
Claude at run time only when the user sets an API key and passes `--live`; by default it
uses recorded responses and makes no network calls.

## Rules checklist

- [ ] Shares only; no QNX timings or comparisons with other systems anywhere.
- [ ] The words "trace" or "tracing" are not used to describe ntoflame.
- [ ] Never claims "QNX has no profiler".
- [ ] No QNX SDK files in the repository.
- [ ] Video under 3 minutes.
