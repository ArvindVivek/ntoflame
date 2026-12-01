# Voiceover script

Narration for the demo video. It is written to be spoken by one person at an easy pace,
the way you would explain the project to a friend who builds software: whole sentences,
and each scene hands over to the next. Read it aloud once with a timer before recording.

Every number spoken here is in `evidence/`; the table at the end says where. The numbers
are from the development run of 2026-11-30. After the quiet-machine run
(`docs/windows-runbook.md` section 7), read the new files and change the spoken numbers
to match before recording.

## The script

### Scene 1. The problem (0:00 to 0:32)

*Picture: a terminal on a QNX target with `pidin` output scrolling, then stillness.*

> Picture a long day at the test bench. One process on your QNX target is taking far
> longer than it should, people are waiting on you, and all you want to know is where the
> time is going. On Linux I would run perf and look at a flame graph without even
> thinking about it. QNX has good tools of its own, like the profiler inside the
> Momentics IDE, but I missed that one-command habit in a terminal, so I built it.

### Scene 2. The demo, live on QNX (0:32 to 1:03)

*Picture: `video/clips/01-record-sqlite.cast`, from the `record` command to the report.
Then the flame graph, `media/sqlite-qnx-wall.svg`.*

> It's called ntoflame, and this is really all there is to using it. Here I'm pointing it
> at SQLite's own benchmark, running on QNX 8.0. That one command copies a small agent
> over ssh, samples every thread's call stack 499 times a second through /proc, and
> brings the recording back, with no rebuild and no IDE. One more command turns it into
> this flame graph, where the wider a box is, the more of the time went there.

### Scene 3. What it found (1:03 to 1:30)

*Picture: the same flame graph, zooming to a `[REPLY: waiting on devb-eide]` leaf, then to
the one under `unixSync` and `fsync`.*

> And here is what it found. SQLite was on the CPU for a little under half of the
> samples. For more than a quarter of them it was parked inside a message send, waiting
> for somebody else to reply. Because ntoflame labels those waits, you can read straight
> off the graph who that somebody was, and for seventeen percent of the samples it was
> devb-eide, the disk driver.

### Scene 4. Why this is a QNX tool (1:30 to 2:09)

*Picture: `video/clips/03-reply-wait.cast` for the first two sentences, then
`video/clips/04-stale-ip-probe.cast` with the FAIL, FAIL, PASS lines.*

> That label is the part that only makes sense on QNX. File I/O here is a message to
> another process, so the kernel knows exactly which server a blocked thread is waiting
> for, and ntoflame simply asks. QNX also taught me something I didn't expect. When I
> read the registers of a thread running on the other CPU, about one read in four came
> back stale, and pausing the thread first wasn't enough. I had to pause it and then wait
> until it had really stopped, and after that the readings agreed 99.9 percent of the
> time.

### Scene 5. Can you trust it? (2:09 to 2:38)

*Picture: `video/clips/02-accuracy-70-30.cast`, ending on the report lines and the
target's own truth line. Then `media/spin-70-30-qnx-cpu.svg`.*

> So can you trust what it tells you? I check it against programs where I already know
> the answer. This one spends exactly seventy percent of its time in a single function,
> and ntoflame measured 69.8 percent on two CPUs and 69.9 on one. I should be upfront
> that all of this ran in a QNX 8.0 virtual machine under QEMU, so these are shares of
> samples and not timings.

### Scene 6. Close (2:38 to 2:47)

*Picture: end card with the repo URL, "Apache-2.0" and "Developer Tooling".*

> ntoflame is open source, and every number you just heard is sitting in the evidence
> folder of the repo. Thanks for watching.

## Word count and timing

417 spoken words (82, 78, 68, 97, 70 and 22 per scene). At 150 words a minute that is
2:47, which is what the scene times above assume; at 140 it is 2:59, so do not read it
slower than that. If a take runs long, the sentence in scene 4 that starts "QNX also
taught me" through the end of that scene can be shortened to its first half.

## Where each spoken number comes from

| Spoken | Exact figure | File |
|---|---|---|
| "499 times a second" | the agent's default rate, printed in every summary line | `evidence/demo/st1-wall.agent.txt` |
| "a little under half" on the CPU | RUNNING 47.7% (46.7 to 48.7) | `evidence/demo/st1-wall.report.txt`, "What the threads were doing" |
| "more than a quarter" waiting for a reply | REPLY 27.6% (26.7 to 28.5) | same |
| "seventeen percent" on devb-eide | 1,737 of 9,972 samples (17.4%) end in `[REPLY: waiting on devb-eide]` | `evidence/demo/st1-wall.folded.txt` (sum the lines that end in that leaf) |
| "about one read in four came back stale" | `variant=nohold ... phase_agree=0.753`, 2,000 samples, FAIL | `evidence/probes/p5-nohold-2cpu.log` |
| "pausing the thread first wasn't enough" | `variant=hold ... phase_agree=0.816`, FAIL | `evidence/probes/p5-hold-2cpu.log` |
| "agreed 99.9 percent of the time" | `variant=hold+wait ... phase_agree=0.999`, 2,000 samples, PASS | `evidence/probes/p5-hold-2cpu.log` |
| "exactly seventy percent" | the target's own clock: `share_a 0.7000` | `evidence/accuracy/2cpu/spin-cpu.truth.txt` |
| "69.8 percent on two CPUs" | 69.8% (68.9 to 70.7; 6,956 of 9,969 samples) | `evidence/accuracy/2cpu/summary.md` |
| "69.9 on one" | 69.9% (69.0 to 70.8; 6,980 of 9,987 samples) | `evidence/accuracy/1cpu/summary.md` |
| "a QNX 8.0 virtual machine under QEMU" | QEMU 10.2.1 with KVM, inside WSL2 on Windows 11 | `evidence/accuracy/2cpu/setup.txt` |

## Rules for anyone editing this

- Keep it sounding like a person talking: whole sentences, no slogans, no lists read
  aloud, and a spoken hand-over between scenes.
- Shares only. Do not say how long anything took on QNX, and do not compare QNX with
  another operating system.
- Do not describe ntoflame with the words "trace" or "tracing", and do not say QNX has no
  profiler; it has one in the Momentics IDE, and the script says so.
- Say only numbers that are in `evidence/`, and update the table above when a number
  changes.
