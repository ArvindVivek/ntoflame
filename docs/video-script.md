# Video shot list ("The dive", under 2:58)

**The narration to record is `docs/voiceover-script.md`.** This file is the shot list that goes with it: what
is on screen while each paragraph is spoken, and where it comes from. The film is a program in `video/`
(see `video/README.md`); the voice sets every scene's length when it is built.

The picture is one continuous screen recording, `video/footage/take.mp4` (317.6 s, recorded 2026-12-11 by
`video/take/demo.sh` against the QNX 8.0 guest under QEMU/KVM), with camera moves, short callouts and three
graphic scenes between its stretches. Left pane: the host shell. Right pane: an ssh session on the QNX target. The flame
graph opens in a browser window on the same screen. Nothing is spliced: each take paragraph plays a stretch of
the one recording (`video/footage/EDL.json`), waits sped up with a speed badge, actions at 0.9x to 1.15x. The
only footage left out lies where a graphic scene stands between two stretches, plus the first second of
paragraph 4, in which the browser frame does not change (`video/take/README.md`).

| # | Paragraph | Picture | Source |
|---|---|---|---|
| 1 | The problem | Take: `uname` on the target, the SQLite benchmark starts, `pidin` repeats its thread state in the right pane. Zoom on the `pidin` line: "one instant at a time". Disclosure chip for the first 4.6 s. | take, `0` to `pidin-hold` |
| 2 | One command | Take, continuing without a cut: `ntoflame record` typed and run; inset diagram of the path (host, agent on QNX, /proc, back to host) during the sped-up wait; "58172 samples, 499 a second". The narration places ntoflame beside the Momentics profiler. | take, `pidin-hold` to `rec-read` |
| 3 | The report | Take: the report's state table and the first wait line; zoom on `[REPLY: waiting on devb-eide]`, "blocked on the disk driver"; the camera dives into that line. | take, `rec-read` to `svg-open` |
| 4 | The flame graph | Take: the flame graph in the browser; the pointer on a wait leaf, a search for `devb-eide` (the graph's own count, "64.0% of samples match"), a click into `getPageNormal`. | take, `svg-open+1` to `svg-close` |
| 5 | Why QNX | Graphic: a thread's read is a MsgSend to devb-eide, so the kernel knows the server each blocked thread waits on; then the register check, 79.7 % read while running against 99.9 % after the thread stops. | `Graphics.tsx`, `WhyQnx`; `evidence/probes/p5-*.log` |
| 6 | Explain | Take: `ntoflame explain` sends the text report in a live model call (timer, labelled "Live model call"); suggestion 1, a larger page cache, with its share checked against the report. | take, `svg-close+0.9` to `fix-start` |
| 7 | One change | Take: the benchmark recorded again with `--cachesize 100000`; `ntoflame diff`; zoom on the `getPageNormal` row, 63.0% to 0.7%. | take, `fix-start` to `getpage-row+3.4` |
| 8 | Before and after | Graphic: the two flame graphs from the take side by side, a divider sweeps; 58,172 and 17,263 samples. | `Graphics.tsx`, `BeforeAfter`; take stills at `svg-open`, `svg2-open` |
| 9 | A known answer | Take: a planted program spends 70 % in one function; ntoflame reports 69.4%; the program's own clock prints `share_a`, 70.0%. | take, `spin-rec` to `truth-hold` |
| 10 | Measured on QNX 8.0 | Graphic: "Shares of samples, not timings"; 70.0 % for a true 70 %, 99.9 % of waits labelled, 63 % of samples in page reads and under 1 % after one change (four pairs), with the disclosure chip; end card with the repo, Apache-2.0, the category and the QNX logo. | `Graphics.tsx`, `Close`; `src/data.ts` `numbers` |

The draft plan had a fourth graphic, "Where it fits" (an IDE profiler beside one command), between paragraphs 1
and 2. It became the first sentence of paragraph 2: the take scenes have fixed minimum lengths (their footage
plays at no more than 1.15x), and with the graphic the film ran over 2:58. `video/take/README.md` has the
numbers.

## Rules for the cut

- Show shares and counts only. Never show wall-clock timings or compare QNX with another OS. The film says
  so on screen in paragraph 10.
- Never use the words "trace" or "tracing" to describe ntoflame.
- Never say "QNX has no profiler". Momentics has an Application Profiler in the IDE; ntoflame is the
  command-line, flame-graph side. Paragraph 2 says so.
- A number in a take callout is read from the screen while recording (`take.events.json`, mark values); a number
  on a graphic is in `evidence/` (`src/data.ts`, `numbers`, with its file).
- The model call in the take is live and is labelled "Live model call"; nothing in the film replays a reply.
- The official QNX logo appears only in the take's badge and on the end card. No other logos.
