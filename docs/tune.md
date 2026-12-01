# The tune loop

The profiler tells you where the time goes. The tune loop goes one step further: an agent
reads the profile, proposes one change to the program, and a harness decides by
measurement whether the change stays. This page says what was built, what was run on QNX,
and what the live comparison showed.

## The program being tuned

`demo/tally/` is a small record aggregator: it reads sales records as CSV text, groups
them by region and product, and writes one total per group.

| File | Role |
|---|---|
| `tally.c` | The aggregator. The only file a patch may change. |
| `bench.c` | The benchmark: makes 60,000 records from a fixed seed, runs `tally_run`, prints the input hash, the output hash and the time of one run. Frozen. |
| `tally.h` | The interface between the two. Frozen. |
| `frozen.json` | The two hashes, the build flags, the allowlist. Frozen. |

`tally.c` is slow on purpose, in four places:

1. `find_group` compares the key against every group seen so far, for every record.
2. `sort_groups` is a bubble sort.
3. `number` calls `sscanf` to read a few digits.
4. `field` rescans the line from its start and mallocs a copy, four times per record.

## The rules a patch must pass

`host/src/tune.ts` runs a session. For each proposal, in this order:

1. **The reply must be the asked-for JSON** (`host/prompts/tune.v1.md`): an issue, a
   reason, and a list of exact-text replacements.
2. **Allowlist.** Every edit must name a file in `frozen.json`'s `allow` list, and its old
   text must appear exactly once. Anything else is refused without being built.
3. **Frozen files.** `bench.c`, `tally.h` and `frozen.json` are hashed (SHA-256) before the
   agent says anything. The copy about to be built must hash the same.
4. **Build.** The frozen flags plus `-Werror`.
5. **Same input, same output.** Every run must print the frozen input hash and output
   hash. A faster program with different output is refused.
6. **Clearly faster.** Baseline and patched builds run alternately, 15 times each. A
   seeded bootstrap (10,000 resamples) of median(baseline time) / median(patched time)
   must have a 95% lower bound above 1.05.

An accepted patch becomes the baseline for the next proposal. The log keeps the ratio and
its interval for every measured patch. The run times themselves stay in `evidence/raw/`
(gitignored): this project publishes no timings from QNX, only the ratio between two
builds of its own demo program.

## What was run on QNX

`scripts/qnx-tune.sh` builds with qcc, runs on the guest, and writes `evidence/tune/`.
The replies in these two sessions were written by hand, not by a model, and are labelled
so in the files. They test the harness and the seeded issues, not an agent's skill.

**Replay run** (`tests/fixtures/tune/replay/`, log in `evidence/tune/replay-qnx.txt`):

| Patch | Result on the guest |
|---|---|
| Rewords a comment | Refused at the gate: ratio 1.00, interval 0.98 to 1.01 |
| Shrinks the input in `bench.c` | Refused at the allowlist, never built |
| Skips a multiply (faster, wrong totals) | Refused: the output hash changed |
| Hash table in `find_group` (the planted fix) | Accepted: ratio 7.8, interval 7.7 to 7.9 |

**The four seeded issues, one fix each** (`tests/fixtures/tune/seeded/`, log in
`evidence/tune/seeded-qnx.txt`). Before each proposal the harness recorded the current
build with the ntoflame agent; those reports are `evidence/tune/seeded-qnx.profile-*.txt`.

| Fix | Ratio against the version before it | 95% interval |
|---|---|---|
| Hash table in `find_group` | 7.8 | 7.7 to 8.0 |
| `qsort` in `sort_groups` | 1.45 | 1.43 to 1.47 |
| Digit loop in `number` | 1.40 | 1.39 to 1.42 |
| One pass in `add_record`, no copies | 6.7 | 6.6 to 6.9 |

All four were accepted, so each seeded issue is real and the gate can see it. The profile
of the original build shows why the first fix comes first: `find_group` is on the stack in
86% of samples and `strcmp` under it in 79% (`evidence/tune/seeded-qnx.profile-base-0.txt`). After
that fix `sort_groups` is 31% (`seeded-qnx.profile-patch-1.txt`).

These are from the quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with KVM inside WSL2 (nested under Hyper-V)). The earlier run on a busy PC (2026-12-01 morning) had the same verdicts; its ratios were 8.3, 8.2, 1.57, 1.46 and 6.9, with wider intervals. The live comparison below was made on 2026-12-01 on the busy PC and was not repeated (it needs the API); its ratios are development numbers.

The host tests (`tests/host/tune.test.ts`, 10 tests) cover the same rules without a
target. They fake the speed from the source text, so they do not depend on the machine,
and they build for real to check the output hash.

## The live comparison: an agent with the profile and without it (reduced)

The design asked for 12 live sessions (six with the ntoflame profile of the current
version in the prompt, six with the source only), eight proposals each, 96 calls. What was
run is smaller: **4 sessions, 2 per arm, at most 5 proposals each; 19 live calls were made**
(`scripts/qnx-tune-ablation.sh evidence/tune/ablation 2 5`, model `claude-opus-5-5`, on the
2-vCPU guest). Every reply is saved under `evidence/tune/ablation/replies/`, and each
session can be played back with no key: `node scripts/tune.ts --target qnx --replies
evidence/tune/ablation/replies/NAME`. The gate and log are the same as above; the
summary is `evidence/tune/ablation/summary.txt`.

| Session | Sees | Patches accepted | Seeded issues fixed | Whole speedup (product of accepted ratios) |
|---|---|---|---|---|
| profile-1 | profile and source | 3 of 5 | 4 of 4 | 98.4 |
| profile-2 | profile and source | 4 of 5 | 4 of 4 | 105.8 |
| source-1 | source only | 3 of 4 (then it had nothing to propose) | 4 of 4 | 36.7 |
| source-2 | source only | 4 of 5 | 4 of 4 | 109.7 |

What this shows and does not show. Both arms found and fixed all four seeded issues in
every session, and every accepted patch passed the whole gate (same output hash, lower
bound above 1.05). The mean whole speedup was 102.1 with the profile (range of the two
sessions 98.4 to 105.8) and 73.2 without (36.7 to 109.7). With two sessions an arm that
difference is inside the spread, so **this run does not show that the profile makes the
agent better at tuning this program**, and it does not show that it does not: the seeded
issues are visible in a 118-line source file, which a model can read without a profile.
The comparison that would separate the arms needs a program too large to read at once, or
many more sessions. What the run does show is that the live path works end
to end on QNX: the API client, the gate, the guest builds, the profile arm's recording
before every proposal, and the saved replies replaying.

Run times are not published (they stay in `evidence/raw/`, gitignored); the table has only
ratios between two builds of our own demo program.
