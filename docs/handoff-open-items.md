# Handoff: status of the eight items (final, 2026-12-01)

Every item that was open on the previous handoff is done. What is left is not engineering:
the quiet-machine rerun (one command), the video cut, and Arvind's steps (public repo,
URLs, submit). Each section says what was done, with the commit and the evidence file.

## State

- Code and evidence at commit `3022632` and later docs commits; pushed to origin main.
- Gate: `make test` gives `C tests: 64 passed, 0 failed`, `tests 239`, `fail 0`. From a
  fresh clone (`npm ci`): 236 passed and 3 skipped; with `make test-qnx-fixtures` (guest
  running) 239 passed and 0 skipped. Both run by hand on 2026-12-01 (verified by running).
- The guest is stopped at the end. `scripts/qnx-rerun-all.sh` rebuilds it (2 vCPUs, then 1).
- Live API calls made in total: **21** (see items 1 and 2). Nothing was printed or
  committed of the key; a scan of the tree for the key's prefix finds nothing.
- All timing-like numbers are development numbers (shared PC). The coordinator reruns
  with `scripts/qnx-rerun-all.sh` (one command, about 40 minutes, no API call).

## Item 1. W13, the live explain flow: done

- Commit `467888f`. Script `scripts/qnx-explain-live.sh` (`before`, `ask`, `replay`,
  `after "ARGS"`, `summary`).
- First attempt (1 call, commit history `0b49f08` onwards): the 20 s windows of the two runs
  covered different parts of the benchmark, so the diff mixed tests (for example
  `sqlite3RunVacuum` 15.0% to 0.0%). Kept in `evidence/explain/first-attempt-20s/` with the
  reason. Fixed: each run is now recorded from its start until `speedtest1` exits.
- Final flow (1 call): reply in `evidence/explain/replies/`; `replay` prints `RESULT PASS`
  with no key. Suggestion 1 was a larger page cache (`PRAGMA cache_size` or `mmap_size`);
  applied as `speedtest1 --cachesize 100000` (`applied.txt`, `applied.args`).
- Measured, whole runs (`evidence/explain/summary.txt`, `diff.txt`): 52,734 samples before,
  16,076 after; samples waiting on `devb-eide` 33,389 (63.3%) before, 4,860 (30.2%) after;
  `getPageNormal` on the stack 70.5% before, 0.6% after (-69.9 points, range -70.3 to
  -69.5). Second pair, `evidence/explain-repeat/`: 53,308 and 16,956 samples. It helped.
- Found on the way: the agent hung a target that exited while recorded (item 9 below).

## Item 2. W11, the tune loop: done, live comparison reduced

- Commits `51113c0`, `ba1ab95`, `0c1f33c` (harness, demo, QNX sessions) and `5178e4f`.
- Live: 4 sessions (2 with the profile, 2 with the source only), at most 5 proposals each,
  **19 live calls**, instead of 12 sessions and 96 calls. `evidence/tune/ablation/` (logs,
  every reply, `summary.txt`). All four sessions fixed all four seeded issues; mean whole
  speedup 102.1 with the profile, 73.2 without; inside the spread of two sessions, so
  `docs/tune.md` claims nothing about the profile helping. The client retries only when no
  answer arrives (`7232c4c`, tests added); no retry was needed.

## Item 3. The two figures with no evidence: done

Removed from `target/qnx/main.c`, `docs/design.md`, `evidence/probes/NOTES.md` item 9, in
favour of `evidence/probes/priority-2cpu.txt` (commit `7ced13b`, text in `f1a445c`), which
now also records the contend workload with the priority left alone (49.4% against 49.1%
from the threads' own CPU clocks) and raised (50.1% against 47.1%; per thread 57.6% and
42.5% against 48.3% and 45.8%).

## Item 4. `qnx-demo.sh` and the SQLite graphs: done

`28d42a8` waits until `speedtest1` is gone from `pidin` before copying it (the three
scripts that run it). `evidence/demo/` and `media/sqlite-qnx-*` regenerated (`5f0ec36`).

## Item 5. Docs sweep: done (`f1a445c`)

README, `target/qnx/README.md`, `docs/design.md`, `docs/qnx-probes.md`, the submission form,
build plan, `evidence/README.md`, runbook, `NOTES.md`: new sampler numbers, the one-CPU
rule and its measurement (50.0% against 49.1%), P8 and P9 (the probe held the single
write open; both libraries pass read-only; the walker reaches the entry function in 0 of
300 stacks without frame pointers, advice `-fno-omit-frame-pointer`), the agent integrity
check, W11, W13, the exit fix. Stale open-item lists removed. The three-thread case that
was "not measured" is now measured (`nftarget contend3`, accuracy rule 7): 33.3% against
32.8% on 1 vCPU; 33.1% against 32.7% on 2 vCPUs (per thread up to 3.0 points off its
clock's share). The only stated limits are scope: x86_64 only, up to three threads tried.
Speedscope output validated against speedscope's own schema
(`evidence/host-tests/2026-12-01-speedscope-schema.md`).

## Item 6. Voiceover: done

`docs/voiceover-script.md`: 416 words, 7 scenes (a new scene 6 for the applied explain
suggestion), conversational, with the table of where each spoken number comes from.
`docs/video-script.md` is the matching shot list.

## Item 7. Clips: done

All six re-recorded against the 2-vCPU guest with the final agent (`5f0ec36`). Clip 05
now shows the recorded live explain reply, then the whole-run diff (idle time capped at 3 s
in the cast).

## Item 8. Fresh-clone gate: done at the final test count

See "State". The runbook section 4.3 has the counts.

## Item 9. Found and fixed during this pass: a target that exits while recorded hung

On QNX 8.0 a process that exits while another process has its `/proc` entry open is
debug-stopped by the kernel until that process lets go. The agent never saw ESRCH, kept
sampling, and the target could not finish (a whole-run SQLite recording was 68.7% STOPPED
samples). `pf_thread_next` now reports a STOPPED thread with why TERMINATED as gone
(`bda8aa4`). Evidence: `evidence/probes/target-exit-before.txt` (diagnosis) and
`target-exit-2cpu.txt` (`scripts/qnx-exit-check.sh`: one thread, two threads, speedtest1;
all pass). Not caught earlier because no earlier recording ended by the target exiting.

## Numbers the video must update

The coordinator edits `video/src/data.ts` (and the scene narration, copied from
`docs/voiceover-script.md`; the scene list is now 7 scenes with the times in that file).
Old, then new, then the file:

| What | Old | New | File |
|---|---|---|---|
| SQLite samples | 9,972 | 9,980 | `evidence/demo/st1-wall.agent.txt` |
| RUNNING | 47.7% | 40.0% (39.1 to 41.0) | `evidence/demo/st1-wall.report.txt` |
| REPLY | 27.6% | 33.7% (32.8 to 34.7) | same |
| READY | 24.3% | 25.3% (24.4 to 26.2) | same |
| MUTEX | 0.4% | 1.0% (0.8 to 1.2) | same |
| on `devb-eide` | 17.4%, 1,737 of 9,972 | 22.0%, 2,191 of 9,980 | `evidence/demo/st1-wall.folded.txt` |
| sampler CPU | 1.1% | 1.3% | `evidence/demo/st1-wall.agent.txt` |
| stale read, no pause | 75.3% | 79.3% | `evidence/probes/p5-nohold-2cpu.log` |
| stale read, pause | 81.6% | 81.9% | `evidence/probes/p5-hold-2cpu.log` |
| pause and wait | 99.9% | 100.0% (1.000) | same |
| spin_a, 2 CPUs | 69.8% (68.9 to 70.7), 6,956 of 9,969 | 69.6% (68.7 to 70.5), 6,888 of 9,899 | `evidence/accuracy/2cpu/summary.md` |
| spin_a, 1 CPU | 69.9% (69.0 to 70.8), 6,980 of 9,987 | 69.9% (69.0 to 70.8), 6,964 of 9,966 | `evidence/accuracy/1cpu/summary.md` |
| reply label | 99.9%, 9,968 of 9,982 | 99.9%, 9,982 of 9,989 | `evidence/accuracy/2cpu/summary.md` |
| probes listed in `built` | P1 to P11 | P1 to P12 | `evidence/probes/NOTES.md` |
| new: explain, applied | | `getPageNormal` 70.5% to 0.6%; 52,734 to 16,076 samples | `evidence/explain/diff.txt`, `summary.txt` |

The flame graphs behind `flames.sqliteWall` and `flames.spinCpu` (`media/sqlite-qnx-wall.svg`,
`media/spin-70-30-qnx-cpu.svg`) and the four terminal clips were regenerated; run
`video/scripts/prep.mjs` again. Clip 05 is new to the video.

## What is left (not engineering)

1. Coordinator: `cd ~/qnx/ntoflame && git pull && scripts/qnx-rerun-all.sh` on a quiet
   machine, then update the quoted numbers from the new files (README, submission form,
   voiceover script, `video/src/data.ts`).
2. Cut the video (under 3 minutes).
3. Arvind: make the repo public, fill in the two URLs in `docs/submission-form.md`, list
   his other entries, submit by Dec 14. No PR was opened, no visibility changed.

## How to work here (for whoever resumes)

- Work in the WSL clone `/home/arvind/qnx/ntoflame`; SDK environment `source
  ~/qnx800/qnxsdp-env.sh`; Node 24 at `/opt/node-v24.23.0-linux-x64/bin`. Guest:
  `~/bin/qnx-guest.sh build|start|stop|status ntoflame ...` (port 2301); after a rebuild
  refresh the host key (`ssh-keygen -R`, `ssh-keyscan`).
- Commits: identity `ArvindVivek <18371231+ArvindVivek@users.noreply.github.com>`, trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit SDK files, images
  or keys. Publish shares and counts only, never QNX timings; the probe's `cost_us`
  stays in `evidence/raw/`.
- Replay the live explain reply: `scripts/qnx-explain-live.sh replay` (no key). Spending
  commands (`ask`, the ablation script with `--live`) need `ANTHROPIC_API_KEY` in the
  environment and the owner's standing approval.
