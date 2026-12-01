# Handoff: the eight open items (written 2026-12-01)

This file is for an agent picking the work up with no other context. Read it top to
bottom, then start at "What to do next, in order".

## How to work here

- Work in the WSL clone `/home/arvind/qnx/ntoflame` (Ubuntu). A video agent works in the
  Windows clone under `video/`: do not touch `video/src` or the Remotion files. Run
  `git pull --rebase origin main` before every push.
- Every script needs the SDK environment: `source ~/qnx800/qnxsdp-env.sh`.
- The guest: `~/bin/qnx-guest.sh build ntoflame --data-size=400 --cpu=N`, then
  `~/bin/qnx-guest.sh start ntoflame 2301`, `stop ntoflame`, `status`. After a rebuild:
  `ssh-keygen -R '[127.0.0.1]:2301'; ssh-keyscan -p 2301 127.0.0.1 >> ~/.ssh/known_hosts`.
  **State at handoff: the guest is stopped. The image on disk is the 1-vCPU one**, so
  `start` gives one CPU; rebuild with `--cpu=2` for anything that needs two.
- From Windows, call WSL through PowerShell (`wsl -d Ubuntu -u arvind -- bash script.sh`),
  not through Git Bash, which mangles the paths. Helper scripts from this session are in
  `/home/arvind/scratch/ntoflame/` (`gc.sh MSGFILE PATHS...` commits with the right
  identity and trailer; `push.sh` pulls with rebase and pushes; `t1.sh` runs `make test`).
- Commits: identity `ArvindVivek <18371231+ArvindVivek@users.noreply.github.com>`, each
  message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never commit QNX SDK files, images or keys. Publish shares and counts only, never
  timings from QNX. The probe's `cost_us` figures are internal and stay in
  `evidence/raw/` (gitignored). Do not use the word "trace" for ntoflame.
- Gate: `make test` must end with `C tests: 64 passed, 0 failed` and `tests 237`,
  `fail 0` (3 skipped in a fresh clone, 0 with `make test-qnx-fixtures`).
- No API call has been made. Do not make one without the owner's say-so.

## Status of each item

### 1. W13, the live `explain` flow: IN PROGRESS, blocked on the paid call

Done (commit `0b49f08`): `scripts/qnx-explain-live.sh` with four steps, `before`, `ask`,
`replay`, `after "ARGS"`. `before` was run on the 2-vCPU guest: speedtest1 with SQLite's
defaults, wall mode, 20 s. Result in `evidence/explain/before.report.txt`: REPLY 57.5%,
RUNNING 29.1%, READY 13.4%; 57% of samples wait on `devb-eide`. The profile the model
will be shown is committed as `evidence/explain/before.sym.json`, so the reply key is
fixed (`explain.v1-e7029419c061f247`).

Not done: `ask` is the one paid API call and it was never made. I did not make it because
the approval reached me only as another agent's message, and the project rule is to ask
the owner before spending money.

Next step, once the owner approves, on a 2-vCPU guest with `make qnx qnx-sqlite` done:

```
ANTHROPIC_API_KEY=... scripts/qnx-explain-live.sh ask      # one call; saves evidence/explain/replies/
scripts/qnx-explain-live.sh replay                         # must print RESULT PASS
scripts/qnx-explain-live.sh after "--cachesize 100000"     # or whatever the suggestion says
```

Read `evidence/explain/suggestions.txt`, pick the first suggestion that can be tried with
speedtest1 options alone (`--cachesize`, `--journal`, `--nosync`, `--exclusive`, `--mmap`),
write which suggestion and which options into `evidence/explain/applied.txt`, and report
`evidence/explain/diff.txt` as it is, including if nothing changed. Note that `after`
needs `evidence/raw/explain/before.nfl`, which exists only in this WSL clone; if it is
gone, rerun `before` first, and then the reply key changes, so `ask` must come after it.
Then replace the hand-chosen change in clip 05 (`video/clips/make-clips.sh`,
`clip_05_diff_one_change`) with the real suggestion and re-record with
`video/clips/make-clips.sh`, and update `docs/build-plan.md` (W13 row) and
`docs/video-script.md` (the paragraph "The `explain` shot (2:25) has no QNX footage").
Pass the key only in the child environment; never print or commit it.

### 2. W11, the tune loop: DONE except the live two-arm comparison

Commits `51113c0` (demo), `ba1ab95` (harness and tests), `0c1f33c` (guest runs).

- `demo/tally/`: `tally.c` (four seeded slow spots), `bench.c`, `tally.h`, `frozen.json`
  (input hash `b39e15a8378622bf`, output hash `d562d534c0c73849`, same natively and on QNX).
- `host/src/tune.ts`: allowlist, frozen-file hash check, build with `-Werror`, 15 against
  15 alternating runs, seeded bootstrap of the median ratio, lower bound above 1.05.
  `scripts/tune.ts` drives it (`--target local|qnx`, `--replies DIR` or `--live`).
  `tests/host/tune.test.ts`: 10 tests, passing.
- Run on the guest with `scripts/qnx-tune.sh`, results in `evidence/tune/`: the replay
  session refused the comment-only patch (gate), the patch to `bench.c` (allowlist) and
  the wrong-output patch (output hash), and accepted the planted fix (ratio 8.3, interval
  7.0 to 8.8). The seeded session accepted all four fixes (8.2, 1.57, 1.46, 6.9). The
  replies in both sessions were written by hand and are labelled so.
- `docs/tune.md` describes all of it (written, committed with this handoff).

Not done: the 12 live sessions (96 paid API calls). The script is
`scripts/qnx-tune-ablation.sh`; it has never been run, so its `--live` path is untested
beyond the unit tests of the API client. `scripts/tune-summary.ts` was tested on the two
recorded sessions. Next step if the owner approves the spend: run it on a 2-vCPU guest,
commit `evidence/tune/ablation/`, and add the summary to `docs/tune.md`. Otherwise leave
`docs/tune.md` as it is: it already says the comparison was not run.

Also not done: `docs/build-plan.md` still says W11 was cut, and M5.1 and M5.2 are not
marked done. The README does not mention the tune loop yet.

### 3. The two figures with no evidence file: IN PROGRESS (evidence regenerated, old text not yet removed)

Finding: the old figures (1,537 samples from 9,980 ticks; SQLite READY 21% to 38%) cannot
be reproduced with the current agent. They came from a sampler that had the bugs fixed
under item 4. `scripts/qnx-priority-check.sh` (commit `0bc9ec1`) now writes
`evidence/probes/priority-2cpu.txt`; the run at commit `0b49f08` shows, on 2 vCPUs:

- spin, CPU mode: 9,954 samples of 9,977 ticks by default; 9,963 of 9,984 with `--priority 11`.
- speedtest1, wall mode: default RUNNING 41.2%, REPLY 34.5%, READY 23.1%; with
  `--priority 11` RUNNING 58.6%, REPLY 29.8%, READY 11.5%.

So raising the priority on two CPUs no longer loses samples, but it does change what wall
mode reports for SQLite (RUNNING up 17 points). Two separate speedtest1 runs differ
anyway, so this one pair does not prove which is closer to the truth. The contend
workload has a known truth and was measured both ways earlier in the session (not saved
to a file): by default the two workers measured 49.9% RUNNING against a truth of 49.2%;
with `--priority 11` 50.3% against 47.3%, and per thread 58.8% and 41.8% against 49.8% and
44.8%. That is the reason to keep the default as it is (priority raised only on one CPU).

Next step: remove the old figures and say the above instead, in these places:

- `target/qnx/main.c` comments near lines 379 and 411 (comment-only change; rerun `make test`).
- `docs/design.md` section 7 table, the two rows starting "Target never blocks" and "The
  agent preempts the thread it wants to sample" (near line 405).
- `evidence/probes/NOTES.md`, numbered item 9 ("Raising the agent's priority on two CPUs
  made things worse"), including its last sentence about overwritten files.
- Add `priority-2cpu.txt` to the table in `evidence/README.md`.
- To put the contend comparison on file, add a `--priority 11` contend recording to
  `scripts/qnx-priority-check.sh` (the contend recording in `scripts/qnx-accuracy.sh`,
  function `one`, shows how to start it and read the truth line).

### 4. The one-CPU limit: DONE in code and measured; the docs still describe the old limit

Commits `1115300` (probe P12 and the `contend` workload), `8e38b1e` (sampler),
`0bc9ec1` (accuracy rule).

Findings:

- QNX's `/proc` cannot tell the thread that was running from one that was waiting for the
  CPU. Probe P12 (`nfprobe preempt`, in `scripts/qnx-probes.sh`) pins two never-blocking
  threads and a higher-priority probe to one CPU; the target says in a shared variable
  which thread is running. Over 3,000 ticks both threads report the same
  `flags`, `tid_flags`, `syscall`, `why`, `what` and priority (3,000 against 3,000). File:
  `evidence/probes/p12-preempt-1cpu.log` and `-2cpu.log`.
- What does tell them apart is each thread's CPU time (`sutime`, steps as small as 217 ns).
  The old rule "CPU time moved since the last tick" marked the running thread every time,
  but also marked the other thread in half the ticks (0.497), because both ran during the
  tick. The new rule picks at most one: the one that moved and was not picked at the tick
  before. P12 on one vCPU: picked the running thread in 1.000 of ticks, the other in 0.000.
- Three more bugs showed up and were fixed in `target/src/sampler.c` (`snapshot`,
  `one_tick`): pausing the running thread handed its CPU to the next one, which then also
  read as RUNNING (74% RUNNING where the truth was 47%), so states are now taken for all
  threads before any pause; the paused thread went to the back of the run queue, so the
  agent decided who ran next (0.84 against 0.14 of the CPU), fixed by reading RUNNING
  threads first and pausing READY ones after; and the agent's timer only fired on clock
  ticks, fixed with `TIMER_PRECISE` in `target/qnx/procfs.c`. On one CPU, threads below
  the agent's priority are no longer paused at all.
- Proof with a known answer, `evidence/accuracy/1cpu/summary.md` and `2cpu/summary.md`
  (rule "contend"): one vCPU, 9,985 of 19,976 worker samples RUNNING (50.0%) against the
  threads' own CPU clocks at 49.1%; per thread 50.0% and 50.0% against 49.0% and 49.2%.
  Two vCPUs: 49.9% against 49.2%. Every other accuracy rule still passes on both.

What is left of the limit (state this in the docs): with three or more equal-priority
threads that all ran within one 2 ms tick on the agent's CPU, the choice among those not
picked last time falls to the highest priority and then thread order; that case has not
been measured. And with `--priority` raised on two CPUs the per-thread split was off by
up to 9 points (item 3).

Next step: rewrite the three places that still describe the old limit:
`README.md` ("Limits we know of: on a one-CPU target ntoflame cannot tell ..."),
`target/qnx/README.md` (the bullet ending "is counted as running too"), `docs/design.md`
(same table row as item 3). Add a P12 paragraph under "What each result decided" in
`evidence/probes/NOTES.md` (the results table already has a P12 row that says "see
below") and update NOTES item 8. Add P12 to `docs/qnx-probes.md`.

### 5. Why P8 and P9 returned 0 stacks: DONE except three stale sentences

Commit `c0fbc50`; write-up in `evidence/probes/NOTES.md` (section "P8 and P9", committed
with this handoff).

Finding: it was the probe, not the libraries. QNX allows one write open of a process's
`/proc/<pid>/as`. The probe held it (to pause threads), so `unw_nto_create` failed with
errno 16 and `bt_get_backtrace` with errno 22. With `nfprobe -w 0` (read-only open) both
libraries walk every stack. `scripts/qnx-unwind-check.sh` writes
`evidence/probes/unwind-check-2cpu.txt` with three cases; the third is a target built
with `-O2 -fomit-frame-pointer` (`make qnx-nofp`): the frame-pointer walker reaches the
entry function in 0 of 300 stacks (average depth 2), both libraries in 300 of 300. The
advice for users is to build with `-fno-omit-frame-pointer`.

Next step: fix the stale text.

- `docs/submission-form.md`, Challenges: "QNX 8.0 dropped the old libbacktrace, and
  neither it nor libunwind gave us stacks of another process, so we wrote our own" is
  wrong now. Say instead that both libraries need the one write open the agent already
  holds and are not on the default image, and that the walker cannot unwind code built
  without frame pointers.
- `README.md`: add one or two sentences on why the walker exists and what it cannot
  unwind, with the build flag. The line "Code built without frame pointers gives short
  stacks" is there; point it at `unwind-check-2cpu.txt`.
- `docs/qnx-probes.md` rows P8 and P9, and `docs/design.md` section 5, still read as if the
  libraries were untested or failed.
- Add `unwind-check-2cpu.txt` to the table in `evidence/README.md`.

### 6. The agent integrity check without `sha256sum`: DONE

Commit `4de9faa`. `record` hashes the local agent, then asks the target: `sha256sum`,
then `openssl dgst -sha256 -r` (the stock image has this one), and if neither exists it
reads the copy back with `cat` and hashes it on the host. It is never skipped; a
difference stops the run before the agent starts. Verified on the guest with
`node scripts/qnx-verify-check.ts`: all three methods accept an unchanged copy and refuse
one with a line added. File: `evidence/probes/agent-check.txt`. NOTES item 4 and the
runbook section 5 are updated. Remaining: add `agent-check.txt` to `evidence/README.md`.

### 7. The gate's "0 skipped" from a fresh clone: DONE

Commits `38baf08`, `7e7d821`. The two QNX-built test files cannot be committed (the
binary contains QNX startup code and links QNX libc), so `scripts/qnx-fixtures.sh` makes
them, and `make test-qnx-fixtures` fetches the SQLite sources, makes the fixtures and
runs the gate with `NTOFLAME_REQUIRE_QNX_FIXTURES=1`, where a missing file fails.
Verified from a fresh clone at `7e7d821`: `make test` 224 passed and 3 skipped of 227;
`make test-qnx-fixtures` 227 passed, 0 skipped. Since then 10 tune tests were added (237
in the working clone, 0 skipped); the fresh-clone check has not been repeated at 237.
Next step: repeat it once at the final commit (`git clone ~/qnx/ntoflame /tmp/x && cd
/tmp/x && npm ci && make test && make test-qnx-fixtures`, guest running) and put the
counts in `docs/windows-runbook.md` section 4.3 and `docs/build-plan.md` (W6 row says 63
and 226).

### 8. Docs with nothing left open: IN PROGRESS

Updated and committed: `evidence/probes/NOTES.md` (results table, P8/P9, item 4),
`docs/windows-runbook.md` (counts, probes, fixtures, agent check, new scripts),
`docs/tune.md` (new).

Not updated yet, besides the places named under items 1 to 5:

- **The quoted numbers are stale.** The evidence was regenerated at commit `0b49f08`
  with the new sampler, and the README, `docs/submission-form.md` and
  `docs/voiceover-script.md` still quote the old run. New values, from
  `evidence/accuracy/2cpu/summary.md` and `1cpu/summary.md`:

  | What | Old text | New file says |
  |---|---|---|
  | `spin_a`, 2 vCPUs | 69.8% (68.9 to 70.7) | 70.3% (69.4 to 71.2), 6,985 of 9,934 |
  | `spin_a`, 1 vCPU | 69.9% (69.0 to 70.8) | 70.4% (69.5 to 71.3), 7,028 of 9,981 |
  | reply label, 2 vCPUs | 9,968 of 9,982 (99.9%) | 9,967 of 9,974 (99.9%) |
  | fsync label, 2 vCPUs | 9,954 of 9,973 (99.8%) | 9,939 of 9,976 (99.6%) |
  | libc stacks reach entry | 19,950 of 19,950 | 19,988 of 19,988 |
  | P5 agreement | 0.753, 0.816, 0.999 | 0.791, 0.858, 1.000 (`p5-*-2cpu.log`) |

- **The SQLite demo was not regenerated.** `scripts/qnx-demo.sh` failed in the final run
  with "cannot create /data/nf/speedtest1: Resource busy": the priority check that ran
  just before it had left a speedtest1 alive. `evidence/demo/` and the SQLite files in
  `media/` are therefore still from the old agent (RUNNING 47.7%, REPLY 27.6%, READY
  24.3%), and the SQLite numbers in the README still match those files. Fix: make
  `scripts/qnx-priority-check.sh` wait for speedtest1 to be gone before it exits (or have
  `qnx-demo.sh` retry after its `slay`), rebuild the 2-vCPU guest, run
  `scripts/qnx-demo.sh`, copy `evidence/demo/st1-wall.svg`, `st1-cpu.svg` and
  `st1-wall.html` to `media/sqlite-qnx-wall.svg`, `sqlite-qnx-cpu.svg` and
  `sqlite-qnx-wall.html`, and update the SQLite numbers everywhere they are quoted.
- `evidence/probes/NOTES.md` setup section says the logs were taken at commit `5b8b050`
  and quotes old P5 figures; they are now from `0b49f08`.
- `docs/build-plan.md`: the status table (W6 counts, W11, W13, M3.6, M5.1, M5.2) and the
  "Still to do" list. The only item meant to stay open there is the quiet-machine rerun.
- `docs/submission-form.md`: test counts (63 and 226 are now 64 and 237).
- `evidence/README.md`: rows for `tune/`, `explain/`, `agent-check.txt`,
  `unwind-check-2cpu.txt`, `priority-2cpu.txt`, and "P1 to P12".
- The six terminal clips in `video/clips/` were recorded with the old agent. Their
  commands still work; their numbers differ slightly from the new evidence.

## What to do next, in order

1. Fix the speedtest1 leftover (item 8), rebuild the guest with `--cpu=2`, run
   `scripts/qnx-demo.sh`, copy the media files.
2. Do the text edits listed under items 3, 4, 5 and 8. They need no guest.
3. Repeat the fresh-clone gate (item 7) and write the counts down.
4. Items 1 and 2 need the owner's approval to spend on the API. Ask, then run the
   commands given there.
5. `make test`, commit, `git pull --rebase`, push, stop the guest.
