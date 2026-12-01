# Voiceover script

Narration for the demo video. It is written to be spoken by one person at an easy pace,
the way you would explain the project to a friend who builds software: whole sentences,
and each scene hands over to the next. Read it aloud once with a timer before recording.

Every number spoken here is in `evidence/`; the table at the end says where. The numbers
are from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V); `scripts/qnx-rerun-all.sh`, `docs/windows-runbook.md` section 7). The shot list is
`docs/video-script.md`.

## The script

### Scene 1. The problem (0:00 to 0:31)

*Picture: a terminal on a QNX target with `pidin` output scrolling, then stillness.*

> Picture a long day at the test bench. One process on your QNX target is far slower
> than it should be, people are waiting, and you just want to know where the time is
> going. On Linux I would reach for perf and a flame graph without thinking about it.
> QNX has good tools of its own, like the profiler inside the Momentics IDE, but I
> missed that one-command habit in a terminal, so I built it.

### Scene 2. The demo, live on QNX (0:31 to 1:00)

*Picture: `video/clips/01-record-sqlite.cast`, from the `record` command to the report. Then the flame graph, `media/sqlite-qnx-wall.svg`.*

> It's called ntoflame. Here I'm pointing it at SQLite's own benchmark, running on QNX
> 8.0. One command copies a small agent over ssh, samples every thread's stack 499 times
> a second through /proc, and brings the recording back, with no rebuild. One more turns
> it into a flame graph, where the wider a box is, the more of the time went there.

### Scene 3. What it found (1:00 to 1:27)

*Picture: the same flame graph, zooming to a `[REPLY: waiting on devb-eide]` leaf, then to the one under `unixSync` and `fsync`.*

> And here is what it found. SQLite was on the CPU in about forty percent of the
> samples, and in about a third of them it was parked in a message send, waiting for
> somebody to reply. ntoflame labels those waits, so you can read off who that somebody
> was: for about a quarter of all the samples, it was devb-eide, the disk driver.

### Scene 4. Why this is a QNX tool (1:27 to 2:02)

*Picture: `video/clips/03-reply-wait.cast` for the first two sentences, then `video/clips/04-stale-ip-probe.cast` with the FAIL, FAIL, PASS lines.*

> That label only makes sense on QNX. File I/O here is a message to another process, so
> the kernel knows which server a blocked thread is waiting for, and ntoflame simply
> asks. QNX also taught me something I didn't expect. When I read the registers of a
> thread on the other CPU, about one read in five came back stale, even after pausing
> the thread. I had to pause it and then wait until it had really stopped, and after
> that the readings agreed essentially every time.

### Scene 5. Can you trust it? (2:02 to 2:27)

*Picture: `video/clips/02-accuracy-70-30.cast`, ending on the report lines and the target's own truth line. Then `media/spin-70-30-qnx-cpu.svg`.*

> So can you trust it? I check it against programs where I already know the answer. This
> one spends exactly seventy percent of its time in a single function, and ntoflame
> measured 70.0 percent on two CPUs and 70.6 on one. All of this ran in a QNX 8.0
> virtual machine under QEMU, so these are shares of samples, not timings.

### Scene 6. Claude's suggestion, applied (2:27 to 2:45)

*Picture: `video/clips/05-diff-one-change.cast`: the recorded Claude reply, then the diff of the two whole runs (`getPageNormal` 63.3% to 0.3%; the run needed 35% to 62% fewer samples).*

> Then I asked Claude to read the SQLite profile. Its first idea was a bigger page
> cache. With that one change, the page reads that sat on over sixty percent of the stacks
> nearly vanished, and the whole run needed a third to two thirds fewer samples.

### Scene 7. Close (2:45 to 2:54)

*Picture: end card with the repo URL, "Apache-2.0" and "Developer Tooling".*

> ntoflame is open source, and every number you just heard is in the evidence folder of
> the repo. Thanks for watching.


## Word count and timing

419 spoken words (77, 62, 64, 87, 61, 47, 21 per scene). At 150 words a minute
that is 2:47, and the scene times above add a few seconds of pause between scenes (they end at
2:54); at 140 words a minute it is 2:59, so do not read it slower than that. If a take runs
long, the sentence in scene 4 that starts "QNX also taught me" through the end of that
scene can be shortened to its first half.

## Where each spoken number comes from

| Spoken | Exact figure | File |
|---|---|---|
| "499 times a second" | the agent's default rate, printed in every summary line | `evidence/demo/st1-wall.agent.txt` |
| "about forty percent" on the CPU | RUNNING 39.1% (38.2 to 40.1) | `evidence/demo/st1-wall.report.txt`, "What the threads were doing" |
| "about a third" waiting for a reply | REPLY 35.3% (34.4 to 36.2) | same |
| "about a quarter" on devb-eide | 2,393 of 9,978 samples (24.0%) end in `[REPLY: waiting on devb-eide]` | `evidence/demo/st1-wall.folded.txt` (sum the lines that end in that leaf) |
| "about one read in five came back stale" | `variant=nohold ... phase_agree=0.797`, 2,000 samples, FAIL | `evidence/probes/p5-nohold-2cpu.log` |
| "even after pausing the thread" | `variant=hold ... phase_agree=0.823`, FAIL | `evidence/probes/p5-hold-2cpu.log` |
| "agreed essentially every time" | `variant=hold+wait ... phase_agree=0.999`, 2,000 samples, PASS | `evidence/probes/p5-hold-2cpu.log` |
| "exactly seventy percent" | the target's own clock: `share_a 0.7000` | `evidence/accuracy/2cpu/spin-cpu.truth.txt` |
| "70.0 percent on two CPUs" | 70.0% (69.1 to 70.9; 6,929 of 9,896 samples) | `evidence/accuracy/2cpu/summary.md` |
| "70.6 on one" | 70.6% (69.7 to 71.5; 7,045 of 9,976 samples) | `evidence/accuracy/1cpu/summary.md` |
| "a QNX 8.0 virtual machine under QEMU" | QEMU 10.2.1 with KVM, inside WSL2 on Windows 11 | `evidence/accuracy/2cpu/setup.txt` |
| "Claude ... a bigger page cache" | suggestion 1 of the live reply | `evidence/explain/suggestions.txt`, `applied.txt` |
| "over sixty percent of the stacks nearly vanished" | `getPageNormal` 61.5% to 63.3% before, 0.3% to 0.6% after, in four quiet pairs (first: change -63.0 points, range -63.4 to -62.5) | `evidence/explain-rerun*/diff.txt` |
| "a third to two thirds fewer samples" | before 40,670, 40,118, 39,659, 39,652; after 24,725, 16,175, 15,110, 25,900 (39%, 60%, 62%, 35% fewer; 25,900 / 39,652 = 0.65) | `evidence/explain-rerun*/summary.txt` |

## Rules for anyone editing this

- Keep it sounding like a person talking: whole sentences, no slogans, no lists read
  aloud, and a spoken hand-over between scenes.
- Shares and counts only. Do not say how long anything took on QNX, and do not compare QNX
  with another operating system.
- Do not describe ntoflame with the words "trace" or "tracing", and do not say QNX has no
  profiler; it has one in the Momentics IDE, and the script says so.
- Say only numbers that are in `evidence/`, and update the table above when a number
  changes.
- Stay between 390 and 420 words.
