# ntoflame build plan

Deadline: 2026-12-15, 2:00 pm ET. Today: 2026-11-28.

Every task is tagged **[MAC]** (done on the Mac with no QNX tools) or **[WIN]** (needs the
Windows PC with QNX SDP 8.0 and the VMware guest). The goal is to finish every [MAC] task
first, so the Windows phase is only: build, run, capture evidence, fix what the guest
disagrees with.

Gate after every task: `make -C <repo> test` passes with real counts, C is clean under
`-std=c11 -Wall -Wextra -Werror` (except `target/qnx/`), `tsc --noEmit` is clean.

Totals: **30 [MAC]** tasks (26 core, 4 optional in M5) and **12 [WIN]** tasks (11 core,
1 stretch). The profiler is complete after W9; M5 and W11 (the tune loop) are optional.

## M0. Scaffold and day-1 probe (this phase)

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M0.1 | [MAC] | Repo layout, LICENSE, README draft, `.gitignore`, Makefile, docs | Files exist; `make test` passes (7/7 tests at scaffold time) |
| M0.2 | [MAC] | Frozen NFL1 contract: `target/include/nfl_format.h` + `host/src/format.ts` | `tests/host/format-parity.test.ts` passes (3 tests) |
| M0.3 | [MAC] | `probes/nftarget.c`, portable target workload with ground truth | Builds with `-Werror` on the Mac; `tests/target/nftarget.test.ts` passes (4 tests; spin share 0.67 to 0.73) |
| M0.4 | [MAC] | `probes/nfprobe.c`, QNX day-1 probe P1 to P10 | Every QNX call it makes is in design.md section 2; compiles in W1 |

## M1. Portable target core

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M1.1 | [MAC] | `target/src/nfl_writer.c`: encode all five record types | C unit test writes a stream; the TS reader (M2.1) parses it back field for field |
| M1.2 | [MAC] | `target/src/fpwalk.c`: frame-pointer walk with the checks in design.md section 5 | Unit tests on synthetic stacks: good chain, misaligned rbp, loop, non-exec return, guard-page truncation, bridge from `[sp]`; all flags correct |
| M1.3 | [MAC] | `target/src/tick.c`: jittered absolute deadlines | Test: 10,000 ticks at 499 Hz, mean period within 1% of 2.004 ms, every period within plus or minus 10%, same seed gives the same sequence |
| M1.4 | [MAC] | `target/include/nfl_backend.h` + `target/src/sim_backend.c` | Sim backend replays a scripted process (2 threads, RUNNING/REPLY/MUTEX, two modules) |
| M1.5 | [MAC] | `target/src/sampler.c`: loop, wall/cpu modes, hold policy, stack reuse, drops, END | Sim run of 1,000 ticks: sample counts per state match the script exactly; reused stacks flagged; END totals add up |
| M1.6 | [MAC] | `target/qnx/procfs.c` + `target/qnx/main.c` written against design.md section 2 | Code review against the API table; every call listed; nothing else under `target/qnx/` (compiled in W5) |
| M1.7 | [MAC] | `make test` builds all portable C with `-Werror` and runs the C unit tests | `make test` reports C test counts alongside node test counts |

## M2. Host pipeline

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M2.1 | [MAC] | `host/src/nfl-read.ts`: bounds-checked parser, skips unknown types, rejects other versions, handles missing END | Round-trip with M1.1 output; fuzz test with 1,000 random truncations never throws anything but a typed error |
| M2.2 | [MAC] | `host/src/elf.ts`: ELF64 symtab, dynsym, build-id, PT_LOAD | Fixtures built with `clang -target x86_64-unknown-linux-gnu -c` (and `-fPIC -shared` if a linker is available); symbol names and addresses match `nm` style expectations stored in the test |
| M2.3 | [MAC] | `host/src/symbolize.ts`: load-bias math, `a - 1` for return addresses, build-id check | Unit tests for PIE and non-PIE mappings; mismatch refuses without `--force` |
| M2.4 | [MAC] | `host/src/fold.ts`: folded stacks plus wait-state leaves | Golden test on a fixture stream: exact folded text; REPLY leaf names the server |
| M2.5 | [MAC] | `host/src/speedscope.ts` | Output passes a structural check against the spec fields; frame indices valid; loads in speedscope (manual screenshot) |
| M2.6 | [MAC] | `host/src/svg.ts`: own flame graph SVG | Well-formed XML; widths sum to the total; golden file; screenshot reviewed in a browser |
| M2.7 | [MAC] | `host/src/stats.ts`: Wilson interval, seeded bootstrap, median ratio | Wilson matches published values to 4 decimals; bootstrap is deterministic per seed |
| M2.8 | [MAC] | `host/src/report.ts` + `host/src/diff.ts` | Golden text output; diff flags only changes whose interval excludes zero |
| M2.9 | [MAC] | `host/src/remote.ts`: ssh/scp wrapper | Tests with a fake `ssh`/`scp` on PATH that record arguments; works with paths containing spaces |
| M2.10 | [MAC] | `host/src/cli.ts`: all commands, `--help`, friendly errors | End-to-end test: fixture `.nfl` to folded, speedscope, svg and report in one run |

## M3. Proof on the Mac, docs, packaging

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M3.1 | [MAC] | Sim end-to-end: `sampler.c` with a sim script of the spin workload, through the host | Report shows `spin_a` 70% plus or minus 1 point |
| M3.2 | [MAC] | `scripts/fetch-sources.sh`: pinned SQLite amalgamation and `speedtest1.c` into `third_party/`, hash checked | Script verifies SHA3-256; speedtest1 builds and runs natively on the Mac with `-fno-omit-frame-pointer` |
| M3.3 | [MAC] | `host/src/ai/client.ts` + `host/prompts/explain.v1.md` + `ntoflame explain` fixture mode | Test runs with no key and no network; prompt version printed in output |
| M3.4 | [MAC] | README and docs final pass; video storyboard with sim output as placeholder frames | Every command in the README runs on the Mac against fixtures |
| M3.5 | [MAC] | Transfer bundle: `git -C <repo> bundle create ntoflame.bundle --all` | `git clone ntoflame.bundle` on a scratch dir gives a tree where `make test` passes |

## M4. Windows phase (the profiler is complete after W9)

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| W1 | [WIN] | SDP env, clone the bundle, `make qnx` (nftarget, nfprobe), `make qnx-unwind` | Binaries in `build/qnx/`; `qcc` warnings fixed in `probes/` |
| W2 | [WIN] | `mkqnximage --type=vmware` guest with 2 vCPUs, ssh working | `ssh root@<ip> uname -a` prints QNX 8.0 x86_64; `mkqnximage --options` saved |
| W3 | [WIN] | Day-1 probes P1 to P11 per `docs/windows-runbook.md` | Every `RESULT` line saved to `evidence/day1/`; kill checks decided per `docs/day1-probes.md` |
| W4 | [WIN] | Apply the probe decisions: hold policy default, walker default | One-line default changes, committed with the probe log that justifies each |
| W5 | [WIN] | `make qnx` builds `ntoflame-agent` from `target/qnx/` + `target/src/` | Clean build; agent runs `--help` on the guest |
| W6 | [WIN] | Host on Windows: `npm ci`, `make test`, `ntoflame record` over ssh | Same test counts as on the Mac; one recorded `.nfl` symbolized end to end |
| W7 | [WIN] | Accuracy runs at 2 vCPUs: spin, reply, libc, fsync | Each meets its pass rule in design.md section 6.1; outputs in `evidence/accuracy/2cpu/` |
| W8 | [WIN] | Same at 1 vCPU (VM setting) | Same pass rules; `evidence/accuracy/1cpu/` |
| W9 | [WIN] | SQLite speedtest1 for QNX; wall and CPU profiles; svg and speedscope | Flame graphs in `evidence/demo/` with the filesystem wait leaf visible; shares only, no timings |
| W10 | [WIN] | Record video footage per `docs/video-script.md` | Raw clips plus final cut under 3 minutes |
| W11 | [WIN] | (Stretch) tune loop: `demo/tally` on the guest, 12 half-size ablation sessions | Gate log with bootstrap intervals in `evidence/tune/` |
| W12 | [WIN] | Submit on Devpost per `docs/submission-form.md` | Submission page live before 2026-12-15 2:00 pm ET |

## M5. Optional extras (only if time remains)

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M5.1 | [MAC] | `demo/tally/` with four seeded issues, frozen benchmark and input hash | Benchmark is deterministic; output hash fixed in the repo |
| M5.2 | [MAC] | Tune harness: allowlist, 15 vs 15 alternating runs, seeded bootstrap gate, fixture-mode agent | Fixture run accepts the planted fix and rejects a no-op patch |
| M5.3 | [MAC] | `--unwind dwarf` via libunwind-nto with cached accessors (only if P6 shows libc truncation) | Written against `libunwind-nto.h`; compiled in W5 |
| M5.4 | [MAC] | VS Code: a task that runs `ntoflame view` on the newest `.nfl` | Task JSON documented in the README |

## Schedule

| Dates | Work |
|---|---|
| Nov 28 to Dec 4 | M1, M2 on the Mac |
| Dec 5 to Dec 7 | M3; bundle ready |
| Dec 8 to Dec 11 | W1 to W9 on Windows (probes first; stop and re-plan if a kill check fails) |
| Dec 12 to Dec 13 | W10 video, README evidence links; W11 only if everything else is done |
| Dec 14 | W12 submit, a day early |
