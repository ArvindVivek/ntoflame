# Voiceover script

Narration for the demo video. It is written in a formal, explanatory register, to be read
by one person at an even pace: whole sentences in the third person, with each scene leading
into the next. Read it aloud once with a timer before recording.

Every number spoken here is in `evidence/`; the table at the end says where. The numbers
are from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V); `scripts/qnx-rerun-all.sh`, `docs/windows-runbook.md` section 7). The shot list is
`docs/video-script.md`.

## Recording note

Record the whole script as one file, `video/voiceover.mp3`, and pause about 2 seconds between paragraphs. Each
paragraph under "The script" is one scene of the video, so one paragraph is read straight through without a
long pause inside it. The build finds the gaps, cuts the paragraphs, times the scenes and the subtitles to the
voice, and checks the length: see `video/README.md`, "Record and rebuild on the Mac".

## The script

### Scene 1. The problem (0:00 to 0:26)

*Picture: a terminal on a QNX target with `pidin` output scrolling, then stillness.*

> A test engineer has a QNX target on the bench. One process on it runs far more slowly
> than expected, and the only evidence so far is a list of running threads that shows
> nothing unusual. QNX already offers a profiler inside the Momentics IDE, but a single
> terminal command that produces a flame graph is missing, and ntoflame was written to
> supply it.

### Scene 2. The demo, live on QNX (0:26 to 0:54)

*Picture: `video/clips/01-record-sqlite.cast`, from the `record` command to the report. Then the flame graph, `media/sqlite-qnx-wall.svg`.*

> Here ntoflame is applied to the benchmark that ships with SQLite, running on QNX 8.0.
> One command copies a small agent to the target over ssh. The agent samples every
> thread's stack 499 times a second through /proc, and the recording returns to the host;
> nothing is rebuilt or instrumented. A second command produces a flame graph, in which the width of each box
> shows its share of the samples.

### Scene 3. What it found (0:54 to 1:19)

*Picture: the same flame graph, zooming to a `[REPLY: waiting on devb-eide]` leaf, then to the one under `unixSync` and `fsync`.*

> The graph shows SQLite running on the processor in about forty percent of the samples,
> and blocked in a message send, which on QNX means waiting for another process to reply,
> in about a third. ntoflame labels each wait with the process being waited on, and for
> about a quarter of all samples that process was devb-eide, the disk driver.

### Scene 4. Why this is a QNX tool (1:19 to 1:54)

*Picture: `video/clips/03-reply-wait.cast` for the first two sentences, then `video/clips/04-stale-ip-probe.cast` with the FAIL, FAIL, PASS lines.*

> This labelling depends on QNX itself. File access works by sending a message to a
> separate server process, so the kernel records which server each blocked thread is
> waiting for, and the tool reads it directly. A subtlety appeared as well. Reading the
> registers of a thread on the other processor gave a stale value about one time in five,
> even after the thread had been paused. The sampler therefore waits until the thread has
> actually stopped, after which the readings agreed essentially every time.

### Scene 5. Can you trust it? (1:54 to 2:19)

*Picture: `video/clips/02-accuracy-70-30.cast`, ending on the report lines and the target's own truth line. Then `media/spin-70-30-qnx-cpu.svg`.*

> To confirm the figures, ntoflame was checked against a program with a known answer. The
> test program spends exactly seventy percent of its time in one function, and ntoflame
> reported 70.0 percent on two processors and 70.6 on one. These runs took place in a QNX
> 8.0 virtual machine under QEMU, so the figures are shares of samples and not timings.

### Scene 6. Claude's suggestion, applied (2:19 to 2:40)

*Picture: `video/clips/05-diff-one-change.cast`: the recorded Claude reply, then the diff of the two whole runs (`getPageNormal` 63.3% to 0.3%; the run needed around sixty percent fewer samples).*

> Claude was then asked to read the SQLite profile and suggest a change, and its first
> suggestion was a larger page cache. After that single change, page reads, which had
> appeared on over sixty percent of the stacks, nearly vanished, and the whole run
> needed around sixty percent fewer samples.

### Scene 7. Close (2:40 to 2:49)

*Picture: end card with the repo URL, "Apache-2.0" and "Developer Tooling".*

> ntoflame is open source, and every number in this video is in the evidence folder of the
> repository. Thank you for watching.

## Word count and timing

412 spoken words (64, 70, 60, 85, 61, 50, 22 per scene). At 145 words a minute
that is 2:50, and the scene times above run to 2:49 including short pauses between scenes;
at 140 words a minute it is 2:57, so do not read it slower than that. If a take runs
long, the last two sentences of scene 4 can be cut after "A subtlety appeared as well."

## Where each spoken number comes from

| Spoken | Exact figure | File |
|---|---|---|
| "499 times a second" | the agent's default rate, printed in every summary line | `evidence/demo/st1-wall.agent.txt` |
| "about forty percent" on the CPU | RUNNING 39.1% (38.2 to 40.1) | `evidence/demo/st1-wall.report.txt`, "What the threads were doing" |
| "about a third" waiting for a reply | REPLY 35.3% (34.4 to 36.2) | same |
| "about a quarter" on devb-eide | 2,393 of 9,978 samples (24.0%) end in `[REPLY: waiting on devb-eide]` | `evidence/demo/st1-wall.folded.txt` (sum the lines that end in that leaf) |
| "about one time in five" the register read was stale | `variant=nohold ... phase_agree=0.797`, 2,000 samples, FAIL | `evidence/probes/p5-nohold-2cpu.log` |
| "even after the thread had been paused" | `variant=hold ... phase_agree=0.823`, FAIL | `evidence/probes/p5-hold-2cpu.log` |
| "agreed essentially every time" | `variant=hold+wait ... phase_agree=0.999`, 2,000 samples, PASS | `evidence/probes/p5-hold-2cpu.log` |
| "exactly seventy percent" | the target's own clock: `share_a 0.7000` | `evidence/accuracy/2cpu/spin-cpu.truth.txt` |
| "70.0 percent on two CPUs" | 70.0% (69.1 to 70.9; 6,929 of 9,896 samples) | `evidence/accuracy/2cpu/summary.md` |
| "70.6 on one" | 70.6% (69.7 to 71.5; 7,045 of 9,976 samples) | `evidence/accuracy/1cpu/summary.md` |
| "a QNX 8.0 virtual machine under QEMU" | QEMU 10.2.1 with KVM, inside WSL2 on Windows 11 | `evidence/accuracy/2cpu/setup.txt` |
| "Claude ... a larger page cache" | suggestion 1 of the live reply | `evidence/explain/suggestions.txt`, `applied.txt` |
| "page reads, which had appeared on over sixty percent of the stacks, nearly vanished" | `getPageNormal` 61.5% to 63.3% before, 0.3% to 0.6% after, in four quiet pairs (first: change -63.0 points, range -63.4 to -62.5) | `evidence/explain-rerun*/diff.txt` |
| "around sixty percent fewer samples" | before 38,364 to 40,670; after 14,544 to 16,175 in 11 of 13 pairs (59.7% to 62.1% fewer; the clip shows 40,670 to 13,920, 66%); two stalled pairs of 2026-12-01 (24,725, 25,900) gave 39% and 35%, a host disk stall explained in the evidence file | `evidence/defects/after_bimodal_root_cause.txt`, `evidence/explain-rerun*/summary.txt` |

## Rules for anyone editing this

- Keep the formal, explanatory register: whole sentences, the problem or the tool as the
  subject, no first person, no slogans, no lists read aloud, and a spoken hand-over
  between scenes.
- Shares and counts only. Do not say how long anything took on QNX, and do not compare QNX
  with another operating system.
- Do not describe ntoflame with the words "trace" or "tracing", and do not say QNX has no
  profiler; it has one in the Momentics IDE, and the script says so.
- Say only numbers that are in `evidence/`, and update the table above when a number
  changes.
- Stay between 390 and 420 words.
