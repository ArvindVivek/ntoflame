# Video script (target 2:45, hard limit 3:00)

Screen recording of the Windows host and the QNX guest's ssh session, plus the flame
graph in a browser. No music under the voice. Captions on. Every number on screen comes
from a file in `evidence/`.

| Time | Picture | Voice |
|---|---|---|
| 0:00 to 0:12 | The SQLite flame graph, full screen, already recorded. Cursor hovers a wide gray-blue block. | "This is SQLite's own benchmark running on QNX 8.0. The wide block on the right isn't CPU. It's time the database spends waiting for the filesystem server, under fsync." |
| 0:12 to 0:25 | Title card: "ntoflame: sampling profiler and flame graphs for QNX". | "ntoflame is a command-line sampling profiler for QNX. It records call stacks from a running process through /proc and turns them into flame graphs." |
| 0:25 to 0:45 | Split: terminal running `ntoflame record`, then `ntoflame view`. | "One command records. Nothing to rebuild, no IDE, no kernel trace. Here it samples at 499 times a second for 20 seconds and copies the result back." |
| 0:45 to 1:15 | Zoom into the CPU side: VDBE and B-tree frames. Then click the wait leaf: `[REPLY: waiting on <server>]` under `unixSync`. | "On the left, CPU time in SQLite's bytecode engine and B-tree. On the right, something a CPU-only profiler can't show: on QNX, file I/O is a message to another process, so a blocked thread tells us exactly who it's waiting for. ntoflame names that server in the graph." |
| 1:15 to 1:45 | Accuracy slide from `evidence/accuracy/`: planted 70:30 workload, measured share with interval, at 1 and 2 CPUs. | "Can you trust it? We test it on programs with known answers. This one spends exactly 70% of its time in one function. ntoflame measures (number) on one CPU and (number) on two. A second test is blocked in message passing 95% of the time, and the graph shows it." |
| 1:45 to 2:05 | `docs/qnx-probes.md` table and the stale-ip result line. | "Sampling another CPU's thread has a trap: the saved instruction pointer can be stale. We measured it first, against a live reference, and (hold or no hold) is the default because of that result." |
| 2:05 to 2:25 | `ntoflame report` text output; `ntoflame diff` before and after one change. | "There's a text report for the terminal, and a diff that only flags changes outside the noise." |
| 2:25 to 2:40 | `ntoflame explain` output: the prompt version line, one kept suggestion, one "Left out" line. Then the `diff` row for that function after the change, with its interval. | "Claude reads the report, not your code, and suggests where to look. Each suggestion must name a function in the profile with its real share, or ntoflame leaves it out. We applied one and the diff confirms it." |
| 2:40 to 2:45 | End card: repo URL, Apache-2.0, "Developer Tooling". | "ntoflame. Open source, Apache 2.0. Thanks for watching." |

Rules for the cut:

- Show shares only. Never show wall-clock timings or compare QNX with another OS.
- Never use the words "trace" or "tracing" to describe ntoflame.
- Never say "QNX has no profiler". If Momentics comes up: "Momentics has an Application
  Profiler in the IDE; ntoflame is the command-line, flame-graph side."
- Fill in the (number) placeholders only from `evidence/` files; if a run is missing, cut
  the line.
- Say once, on the first number: "All runs are in a QNX 8.0 VMware guest."

## Placeholder frames (from the Mac simulator)

Until the QNX footage exists, each shot can be blocked out with simulator output. Run
`make demo` first; it writes the recordings and matching ELF files to `build/demo/`. These
frames are for timing the cut only and never appear in the final video, since they are not
QNX output.

| Shot | Placeholder command |
|---|---|
| 0:00 flame graph | `host/bin/ntoflame.ts report build/demo/mixed-wall.nfl --bin build/demo/bin --html build/demo/mixed.html`, open the HTML |
| 0:25 record and view | `host/bin/ntoflame.ts view build/demo/fsync-wall.nfl --bin build/demo/bin` |
| 0:45 wait leaf | the same HTML, click `[REPLY: waiting on fs-sim]` |
| 1:15 accuracy | `host/bin/ntoflame.ts report build/demo/spin-cpu.nfl --bin build/demo/bin` (spin_a near 70%) |
| 2:05 report and diff | `host/bin/ntoflame.ts diff build/demo/spin-wall.nfl build/demo/spin-wall-seed2.nfl --bin build/demo/bin` (no clear change) |
| 2:25 explain | `host/bin/ntoflame.ts explain build/demo/spin-cpu.nfl --bin build/demo/bin` (prints how to record a reply) |
