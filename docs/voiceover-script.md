# Voiceover script

Narration for the submission film, "The dive". It is written in a formal, explanatory register, to be read by
one person at an even pace: whole sentences in the third person, each paragraph leading into the next.

The picture is one continuous screen recording of ntoflame against the QNX 8.0 guest, `video/footage/take.mp4`
(317.6 s, recorded 2026-12-11 by `video/take/demo.sh`), with three graphic scenes between its stretches. Every number spoken
over the take is on the screen at that moment (`video/footage/take.events.json`, mark values); every number
spoken or shown on a graphic is in `evidence/`. The table at the end says where each one comes from. The shot list is
`docs/video-script.md`.

## Recording note

Record the whole script as one file, `video/voiceover.mp3`, and pause about 2 seconds between paragraphs. Each
paragraph under "The script" is one scene of the film, so read a paragraph straight through without a long
pause inside it. The build finds the gaps, cuts the paragraphs, times the scenes, the take and the subtitles to
the voice, and checks the length: see `video/README.md`, "Record and rebuild on the Mac".

"devb-eide" is read "dev B, E I D E"; "getPageNormal" is read "get page normal"; "ssh" and "pidin" are read
"S S H" and "P I D in".

## The script

### Scene 1. The problem

*Picture: The take: `uname` on the target, the SQLite benchmark starts, and the right pane repeats `pidin` for its thread state. Zoom on that line, "one instant at a time". The disclosure chip for the first seconds.*

> A SQLite benchmark is started on a QNX 8.0 target, and the right pane then reads its thread state with pidin.
> Each line is true for one instant; none says where the time goes.

### Scene 2. One command

*Picture: The take, continuing: `ntoflame record` typed and run; a small diagram of the path (host, agent on QNX, /proc, back to the host) while the wait plays sped up; the agent's summary line, "58172 samples, 499 a second".*

> Momentics profiles QNX programs inside the IDE. ntoflame works from a terminal: one command records the whole
> run. A small agent on the target samples every thread while the benchmark runs. When the run ends, the
> recording returns to the host: 58,172 samples at 499 a second.

### Scene 3. The report

*Picture: The take: the report's tables; zoom on the first wait line, `52.2% [REPLY: waiting on devb-eide] in MsgSend`, "blocked on the disk driver".*

> ntoflame report turns the recording into text, giving every thread state and wait a share of the samples with
> a 95 percent range. The largest wait comes first: a message sent to devb-eide, the disk driver, blocked 52.2
> percent of all samples.

### Scene 4. The flame graph

*Picture: The take: the flame graph in the browser; the pointer on a `[REPLY: waiting on devb-eide]` box, a search for `devb-eide`, a click into `getPageNormal`.*

> The same recording opens as a flame graph in the browser, where blocked time is drawn in blue-gray and
> labeled with the process it waits for. A search for devb-eide lights about two thirds of the samples, and a
> click on the function that reads database pages, getPageNormal, shows most of them beneath it.

### Scene 5. Why QNX

*Picture: Graphic: a read is a MsgSend to devb-eide, so the kernel knows the server; then the register check, 79.7% without the pause, 99.9% after the thread stops.*

> A file read on QNX is a message to the driver, so the kernel records which process each blocked thread waits
> on, which the agent reads from the process file system. Registers read while a thread runs were right only
> 79.7 percent of the time, so the agent stops each thread first.

### Scene 6. Explain

*Picture: The take: `ntoflame explain --live`, with a timer labelled "Live model call"; suggestion 1 with its share checked against the report, and its Try line, which keeps more pages cached.*

> ntoflame explain sends only the text report, not the recording, to a model in a live model call, and checks
> each suggestion's share against the report. Its first suggestion is to keep more database pages cached, so
> that fewer are read from disk.

### Scene 7. One change

*Picture: The take: the benchmark started again with `--cachesize 100000` (a sweep marks the option), recorded, then `ntoflame diff`: the sample counts, and the `getPageNormal` row, 63.0% to 0.7%.*

> The benchmark is recorded again with one option changed, a page cache of one hundred thousand pages, and
> ntoflame diff then compares the two recordings function by function. The largest change is in the function
> that reads the pages: getPageNormal falls from 63 to 0.7 percent.

### Scene 8. Before and after

*Picture: Graphic: the two flame graphs from the take side by side, a divider sweeps; 58,172 and 17,263 samples.*

> The two flame graphs show the same benchmark before and after. The second run needed 17,263 samples instead of
> 58,172, with far fewer disk reads.

### Scene 9. A known answer

*Picture: The take: `nftarget spin` pinned with `on -C 1` and recorded in CPU mode; the report's `spin_a` line, 69.4%; the program's own truth line, 70.0%.*

> A last test has a known answer: a planted program pinned to one processor spends 70 percent of its time in one
> function. ntoflame reports 69.4 percent, and the program's own clock measures 70 percent.

### Scene 10. Measured on QNX 8.0

*Picture: Graphic: "Shares of samples, not timings"; three cards from `evidence/`, 70.0% for a true 70%, 99.9% of waits labelled, and 63% of samples in page reads, under 1% after one change, with the disclosure chip; then the end card with the repository, Apache-2.0, the category and the QNX logo.*

> These are shares of samples, not timings, measured in a QNX 8.0 virtual machine, and each figure is in the
> repository's evidence folder. ntoflame is open source under the Apache 2.0 license.

## Word count and timing

411 spoken words (34, 47, 42, 55, 52, 43, 46, 25, 35, 32 per scene). The final recording (2026-12-14, macOS) was sped up 6.2 percent by `npm run voice`, and the film runs 2:54.2, under the
2:58 limit, with 44 caption cues and the take on screen for 71.4 percent of it (124.4 s). (The earlier placeholder voice, Windows
System.Speech, read it in 3:13.4 and the film then ran 2:57.0.) A recorded voice longer than about 3:15 makes `npm run voice` fail: cut words, not pauses.

## Where each spoken number comes from

| Spoken | Exact figure | Source |
|---|---|---|
| "Momentics profiles QNX programs inside the IDE" | the Momentics Application Profiler, part of the IDE (verified) | `docs/research.md` |
| "a QNX 8.0 target" | `uname -a` prints `QNX ... 8.0.0 ... x86_64` | take, mark `uname` |
| "58,172 samples at 499 a second" | the agent's summary line: `recorded 58172 samples ... at 499 per second` | take, mark `rec-done` |
| "a message sent to devb-eide, the disk driver, blocked 52.2 percent of all samples" | `52.2% (51.7 to 52.6) [REPLY: waiting on devb-eide] in MsgSend`, the first line under the waits | take, mark `wait-first` |
| "about two thirds of the samples" | the flame graph's search: `64.0% of samples match`; the recording itself gives 37,933 of 58,172 (65.2%), and the graph leaves out boxes narrower than one pixel (`MIN_FRAME_PX`, `host/src/svg.ts`), which the search cannot match | take, mark `search` |
| "getPageNormal, shows most of those waits beneath it" | 27,919 of the 37,933 devb-eide samples (73.6%) have `getPageNormal` on the stack | `ntoflame fold` of the take's `before.nfl` |
| "right only 79.7 percent of the time" | `variant=nohold ... phase_agree=0.797`, 2,000 samples, FAIL | `evidence/probes/p5-nohold-2cpu.log` |
| "pauses each thread until it stops" | `variant=hold+wait ... phase_agree=0.999`, PASS | `evidence/probes/p5-hold-2cpu.log` |
| "keep more database pages cached" | suggestion 1 of the live model call, its Try line: raise `PRAGMA cache_size` "so pages stay cached" | take, marks `sug-head`, `sug-try` |
| "one hundred thousand pages" | `./speedtest1 ... --cachesize 100000` | take, mark `fix-start` |
| "getPageNormal falls from 63 to 0.7 percent" | the diff's `getPageNormal` row: `63.0% 0.7%` | take, mark `getpage-row` |
| "17,263 samples instead of 58,172" | the diff's header: `58,172 samples` before, `17,263 samples` after | take, mark `counts` |
| "70 percent of its time in one function" | `nftarget spin` is built to spend 70% in `spin_a` and 30% in `spin_b` | `probes/nftarget.c` |
| "ntoflame reports 69.4 percent" | `69.4% (68.1 to 70.6) spin_a` | take, mark `spin-report` |
| "the program's own clock measures 70 percent" | `share_a` on the program's truth line | take, mark `truth` |
| the close card's 70.0% for a true 70% | 70.0% (69.1 to 70.9; 6,929 of 9,896 samples) | `evidence/accuracy/2cpu/summary.md` |
| the close card's 99.9% of waits labelled | 9,963 of 9,971 samples `[REPLY: waiting on nftarget]` | `evidence/accuracy/2cpu/summary.md` |
| the close card's 63% of samples in page reads, under 1% after one change | `getPageNormal` 61.5% to 63.3% before (mean 62.55%), 0.3% to 0.6% after, in four pairs | `evidence/explain-rerun*/diff.txt` |
| "a QNX 8.0 virtual machine" | QEMU 10.2.1 with KVM, inside WSL2 on Windows 11 | `evidence/accuracy/2cpu/setup.txt` |

Sample counts are time: the agent takes 499 samples a second, so a count grows with the length of the run, and
the length of a run depends on how busy the host is. The film therefore states the effect of the change as a
share. The take's own pair needed 70 percent fewer samples and the quiet-host pairs of 2026-12-02 needed 62
percent fewer (`evidence/defects/after_bimodal_root_cause.txt`); in every pair the share of page reads fell
from about 63 percent to under 1.

## Rules for anyone editing this

- Keep the formal, explanatory register: whole sentences, the problem or the tool as the subject, no first
  person, no slogans, no lists read aloud, and a spoken hand-over between paragraphs.
- Shares and counts only. Do not say how long anything took on QNX, and do not compare QNX with another
  operating system.
- Do not describe ntoflame with the words "trace" or "tracing", and do not say QNX has no profiler; it has one
  in the Momentics IDE, and scene 2 says so.
- A number spoken over the take must be on the screen in the take; a number spoken over a graphic must be in
  `evidence/`. Update the table above when a number changes, and give `video/src/data.ts` the same words
  (`npm run voice` checks that they match).
- Stay between 400 and 440 words.
