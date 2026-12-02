# Handoff: status of the eight items (final, 2026-12-01)

Every item that was open on the previous handoff is done. What is left is not engineering:
the video cut (the quiet-machine rerun is done), and Arvind's steps (public repo,
URLs, submit). Each section says what was done, with the commit and the evidence file.

## State

- Code and evidence at commit `3022632` and later docs commits; pushed to origin main.
- Gate: `make test` gives `C tests: 64 passed, 0 failed`, `tests 239`, `fail 0`. From a
  fresh clone (`npm ci`): 236 passed and 3 skipped; with `make test-qnx-fixtures` (guest
  running) 239 passed and 0 skipped. Both run by hand on 2026-12-01 (verified by running).
- The guest is stopped at the end. `scripts/qnx-rerun-all.sh` rebuilds it (2 vCPUs, then 1).
- Live API calls made in total: **21** (see items 1 and 2). Nothing was printed or
  committed of the key; a scan of the tree for the key's prefix finds nothing.
- All numbers are from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V)), made with `scripts/qnx-rerun-all.sh` (one command, about 40 minutes, no API call). The live explain reply and the tune ablation are the exceptions (live API calls on 2026-11-30 and 2026-12-01); the ablation ratios are development numbers.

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
- Measured on the development PC, whole runs (`evidence/explain/summary.txt`, `diff.txt`): 52,734
  samples before, 16,076 after; `getPageNormal` on the stack 70.5% before, 0.6% after. Second
  pair, `evidence/explain-repeat/`: 53,308 and 16,956 samples.
- Measured again on the quiet machine, four quiet before-and-after pairs (`evidence/explain-rerun/`, `explain-rerun-2/`, `-3/`, `-4/`): the default-cache run took 39,652 to 40,670 samples every time, the run with the larger cache 24,725, 16,175, 15,110 and 25,900 (35% to 62% fewer; a fifth recording made for the video clip gave 13,920, 66% fewer; nine more pairs on 2026-12-02 gave 62.0% each time, see below); `getPageNormal` on the stack in 61.5% to 63.3% of the samples before and 0.3% to 0.6% after. The long
  runs (24,725 and 25,900 samples) differ from the fast ones only in samples waiting on `devb-eide`
  (14,053 and 15,635 against 5,875 and 4,808); the other samples are 10,265 to 10,672 in all four.
  Root cause (`evidence/defects/after_bimodal_root_cause.txt`, commit below): the longer run is the guest
  waiting 18 to 20 s longer for its virtual disk; on the quiet host the after run is 29.8 s and 62.0% fewer
  samples in 9 of 9 repeated pairs and 69 of 69 runs, with the profiler, host disk load, host CPU load, the
  vmdk boot path, the image and file system state each ruled out; the host stall itself did not come back and
  its trigger is not claimed. The number that does not depend on it: samples not waiting on the disk are
  40.5% to 43.0% fewer in all 13 pairs. It helped every
  time: 62% fewer samples on a quiet host (35% to 39% in two stalled runs), where the development pairs had shown 70%.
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
now also records the contend workload with the priority left alone (49.7% against 49.2%
from the threads' own CPU clocks) and raised (50.1% against 47.2%; per thread 56.2% and
44.0% against 48.5% and 46.0%).

## Item 4. `qnx-demo.sh` and the SQLite graphs: done

`28d42a8` waits until `speedtest1` is gone from `pidin` before copying it (the three
scripts that run it). `evidence/demo/` and `media/sqlite-qnx-*` regenerated (`5f0ec36`).

## Item 5. Docs sweep: done (`f1a445c`)

README, `target/qnx/README.md`, `docs/design.md`, `docs/qnx-probes.md`, the submission form,
build plan, `evidence/README.md`, runbook, `NOTES.md`: new sampler numbers, the one-CPU
rule and its measurement (50.0% against 49.2%), P8 and P9 (the probe held the single
write open; both libraries pass read-only; the walker reaches the entry function in 0 of
300 stacks without frame pointers, advice `-fno-omit-frame-pointer`), the agent integrity
check, W11, W13, the exit fix. Stale open-item lists removed. The three-thread case that
was "not measured" is now measured (`nftarget contend3`, accuracy rule 7): 33.3% against
32.9% on 1 vCPU; 32.9% against 32.8% on 2 vCPUs (per thread up to 4.4 points off its
clock's share). The only stated limits are scope: x86_64 only, up to three threads tried.
Speedscope output validated against speedscope's own schema
(`evidence/host-tests/2026-12-01-speedscope-schema.md`).

## Item 6. Voiceover: done

`docs/voiceover-script.md`: 419 words, 7 scenes (a new scene 6 for the applied explain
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

### Final values, quiet-machine run of 2026-12-01

One guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under
Hyper-V). These replace the "New" column above everywhere in `video/src/data.ts` and in the
scene narration, which is `docs/voiceover-script.md` (already updated, 419 words):

| What | Final value | File |
|---|---|---|
| SQLite samples | 9,978 | `evidence/demo/st1-wall.agent.txt` |
| RUNNING | 39.1% (38.2 to 40.1) | `evidence/demo/st1-wall.report.txt` |
| REPLY | 35.3% (34.4 to 36.2) | same |
| READY | 24.6% (23.7 to 25.4) | same |
| MUTEX | 1.0% (0.9 to 1.3) | same |
| on `devb-eide` | 24.0%, 2,393 of 9,978 | `evidence/demo/st1-wall.folded.txt` |
| on the process manager | 11.3%, 1,128 of 9,978 | same |
| sampler CPU | 1.2% | `evidence/demo/st1-wall.agent.txt` |
| stale read, no pause | 79.7% (`phase_agree` 0.797) | `evidence/probes/p5-nohold-2cpu.log` |
| stale read, pause | 82.3% (0.823) | `evidence/probes/p5-hold-2cpu.log` |
| pause and wait | 99.9% (0.999) | same |
| spin_a, 2 CPUs | 70.0% (69.1 to 70.9), 6,929 of 9,896 | `evidence/accuracy/2cpu/summary.md` |
| spin_a, 1 CPU | 70.6% (69.7 to 71.5), 7,045 of 9,976 | `evidence/accuracy/1cpu/summary.md` |
| reply label | 99.9%, 9,963 of 9,971 | `evidence/accuracy/2cpu/summary.md` |
| fsync label | 99.6%, 9,930 of 9,965 | same |
| libc stacks reaching `worker_main` | 19,940 of 19,940 | same |
| two threads on one CPU | 50.0% against 49.2% (1 vCPU); 49.6% against 49.2% (2 vCPUs) | `evidence/accuracy/*/summary.md` |
| explain, applied | `getPageNormal` 63.3% to 0.3% (first pair); 40,670 to 24,725 samples (first pair; the others: 40,118 to 16,175, 39,659 to 15,110, 39,652 to 25,900; the development pair had shown 52,734 to 16,076) | `evidence/explain-rerun*/diff.txt`, `summary.txt` |

Two things changed in meaning, not only in value: the applied page cache cut the whole run's
samples by about 62% on a quiet host (35% to 39% when the host's disk stalled; cause in
`evidence/defects/after_bimodal_root_cause.txt`), where the development run had shown 70% fewer (so the narration now says "around sixty percent fewer samples"); and the share of samples waiting on
`devb-eide` is 24.0%, so the narration says "about a quarter", not "about a fifth". The flame
graphs in `media/` and all six clips in `video/clips/` were regenerated from this run
(`video/scripts/prep.mjs` has to be run again).

The flame graphs behind `flames.sqliteWall` and `flames.spinCpu` (`media/sqlite-qnx-wall.svg`,
`media/spin-70-30-qnx-cpu.svg`) and the four terminal clips were regenerated; run
`video/scripts/prep.mjs` again. Clip 05 is new to the video.

## What is left (not engineering)

1. Coordinator: update `video/src/data.ts` and the scene narration from the table above
   (the README, submission form and voiceover script are already updated).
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
