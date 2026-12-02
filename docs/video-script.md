# Video shot list (target 2:49, hard limit 3:00)

**The narration to record is `docs/voiceover-script.md`.** This file is the shot list that
goes with it: what is on screen while each scene is spoken, and where the footage is. The
scene times are the voiceover script's. Real footage for every shot is in `video/clips/`
(terminal recordings made against the QNX guest, with transcripts) and `media/` (the flame
graphs).

Screen recording of the host terminal and the QNX guest's ssh session, plus the flame
graph in a browser. No music under the voice. Captions on. Every number on screen comes
from a file in `evidence/`.

| Scene and time | Picture | Footage |
|---|---|---|
| 1. The problem, 0:00 to 0:26 | A terminal on a QNX target with `pidin` output scrolling, then stillness. | `video/clips/01-record-sqlite.cast`, first lines (`uname`, `pidin`) |
| 2. The demo, 0:26 to 0:54 | The `record` command from start to the report; then the SQLite flame graph. | `video/clips/01-record-sqlite.cast`; `media/sqlite-qnx-wall.svg` |
| 3. What it found, 0:54 to 1:19 | The same flame graph, zooming to a `[REPLY: waiting on devb-eide]` leaf, then to the one under `unixSync` and `fsync`. On screen: RUNNING 39.1%, REPLY 35.3%, 24.0% waiting on `devb-eide`. | `media/sqlite-qnx-wall.svg`, `media/sqlite-qnx-wall.html` |
| 4. Why this is a QNX tool, 1:19 to 1:54 | The wait leaf in the fold output, then the stale-read probe lines FAIL, FAIL, PASS. | `video/clips/03-reply-wait.cast`, `video/clips/04-stale-ip-probe.cast` |
| 5. Can you trust it, 1:54 to 2:19 | The 70:30 program: report lines and the target's own truth line; then the CPU-mode flame graph. On screen: 70.0% on 2 CPUs, 70.6% on 1. | `video/clips/02-accuracy-70-30.cast`, `media/spin-70-30-qnx-cpu.svg` |
| 6. Claude's suggestion, applied, 2:19 to 2:40 | `ntoflame explain` replaying the recorded live reply, suggestion 1 (a larger page cache); then a card for the two whole runs. On screen: `getPageNormal` 63.3% to 0.3%; the whole run's samples in the four quiet-host pairs (40,670 to 24,725, 40,118 to 16,175, 39,659 to 15,110, 39,652 to 25,900; 39%, 60%, 62%, 35% fewer; the two slower runs were a host disk stall, `evidence/defects/after_bimodal_root_cause.txt`) and "60% fewer samples in 11 of 13 pairs". The clip itself is a live re-run (it shows 13,920 samples after). | `video/clips/05-diff-one-change.cast`, `evidence/explain-rerun*/` (the diffs), `evidence/explain/` (the live reply) |
| 7. Close, 2:40 to 2:49 | End card: repo URL, Apache-2.0, "Developer Tooling". | none |

Clip 05 records two whole SQLite runs (about two and a half minutes) and its idle time is
capped at 3 s in the cast, so the footage is a few seconds of commands and output. The
`ntoflame diff` lines it shows are the first rows of the table; the whole table is in
`evidence/explain-rerun/diff.txt`.

Rules for the cut:

- Show shares and counts only. Never show wall-clock timings or compare QNX with another OS.
- Never use the words "trace" or "tracing" to describe ntoflame.
- Never say "QNX has no profiler". Momentics has an Application Profiler in the IDE;
  ntoflame is the command-line, flame-graph side. The voiceover says so.
- Put a number on screen only if it is in `evidence/`; the voiceover script's last table
  says which file each spoken number comes from.
- Say once that all runs are in a QNX 8.0 virtual machine under QEMU (the guest runs under
  QEMU with KVM inside WSL2 on Windows 11; there is no VMware in this project). The
  voiceover does, in scene 5.

## Footage

| Shot | File |
|---|---|
| Record SQLite, report, flame graph | `video/clips/01-record-sqlite.cast`, `media/sqlite-qnx-wall.svg` |
| Accuracy, 70:30 | `video/clips/02-accuracy-70-30.cast`, `media/spin-70-30-qnx-cpu.svg` |
| The wait leaf | `video/clips/03-reply-wait.cast`, `media/reply-qnx-wall.svg` |
| Stale instruction pointer | `video/clips/04-stale-ip-probe.cast` |
| `explain`, then the diff of one change | `video/clips/05-diff-one-change.cast` |
| Ordinary user (not used in the narration; a spare) | `video/clips/06-non-root.cast` |

The clips are recorded again by `video/clips/make-clips.sh`; each one runs real commands
against the guest, so the numbers inside a clip differ a little from the committed
evidence files (a different 10 s of the same program). The numbers the narration speaks
and the numbers on the cards are the evidence files'.

## Placeholder frames (from the Mac simulator)

For timing a cut without a guest only; they never appear in the final video, since they
are not QNX output. Run `make demo` first; it writes the recordings and matching ELF files
to `build/demo/`.

| Shot | Placeholder command |
|---|---|
| Flame graph | `host/bin/ntoflame.ts report build/demo/mixed-wall.nfl --bin build/demo/bin --html build/demo/mixed.html`, open the HTML |
| Record and view | `host/bin/ntoflame.ts view build/demo/fsync-wall.nfl --bin build/demo/bin` |
| Wait leaf | the same HTML, click `[REPLY: waiting on fs-sim]` |
| Accuracy | `host/bin/ntoflame.ts report build/demo/spin-cpu.nfl --bin build/demo/bin` (spin_a near 70%) |
| Diff | `host/bin/ntoflame.ts diff build/demo/spin-wall.nfl build/demo/spin-wall-seed2.nfl --bin build/demo/bin` (no clear change) |
| Explain | `host/bin/ntoflame.ts explain build/demo/spin-cpu.nfl --bin build/demo/bin` (prints how to record a reply) |
