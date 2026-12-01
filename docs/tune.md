# The tune loop

The profiler tells you where the time goes. The tune loop goes one step further: an agent
reads the profile, proposes one change to the program, and a harness decides by
measurement whether the change stays. This page says what was built, what was run on QNX,
and what was not run.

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
| Rewords a comment | Refused at the gate: ratio 0.99, interval 0.95 to 1.03 |
| Shrinks the input in `bench.c` | Refused at the allowlist, never built |
| Skips a multiply (faster, wrong totals) | Refused: the output hash changed |
| Hash table in `find_group` (the planted fix) | Accepted: ratio 8.3, interval 7.0 to 8.8 |

**The four seeded issues, one fix each** (`tests/fixtures/tune/seeded/`, log in
`evidence/tune/seeded-qnx.txt`). Before each proposal the harness recorded the current
build with the ntoflame agent; those reports are `evidence/tune/seeded-qnx.profile-*.txt`.

| Fix | Ratio against the version before it | 95% interval |
|---|---|---|
| Hash table in `find_group` | 8.2 | 7.1 to 8.9 |
| `qsort` in `sort_groups` | 1.57 | 1.26 to 1.76 |
| Digit loop in `number` | 1.46 | 1.26 to 1.67 |
| One pass in `add_record`, no copies | 6.9 | 6.7 to 8.1 |

All four were accepted, so each seeded issue is real and the gate can see it. The profile
of the original build shows why the first fix comes first: `find_group` is on the stack in
86% of samples and `strcmp` under it in 79% (`evidence/tune/profile-before.txt`). After
that fix `sort_groups` is 30% (`profile-after.txt`).

These are development numbers from a PC that was running other guests at the time. The
verdicts did not change between two runs; the ratios moved by a few percent.

The host tests (`tests/host/tune.test.ts`, 10 tests) cover the same rules without a
target. They fake the speed from the source text, so they do not depend on the machine,
and they build for real to check the output hash.

## What was not run: the two-arm comparison with a live agent

The design asks for 12 live sessions, six where the agent sees the ntoflame profile and
six where it sees only the source, eight proposals each: does the profile help the agent
find the seeded issues? That is 96 calls to a paid API. It is built and it has not been
run:

```sh
ANTHROPIC_API_KEY=... scripts/qnx-tune-ablation.sh
```

It saves every reply, so any session can be replayed without a key, and
`scripts/tune-summary.ts` prints, per arm, the seeded issues fixed and the whole speedup
per session with a bootstrap interval. With six sessions an arm the result would be
evidence, not proof. Until it is run, this project makes no claim that the profile makes
an agent better at tuning.
