# ntoflame build plan

Deadline: 2026-12-15, 2:00 pm ET. Plan written 2026-11-28; status updated 2026-11-29.

Every task is tagged **[MAC]** (done on the Mac with no QNX tools) or **[WIN]** (needs the
Windows PC with QNX SDP 8.0 and the VMware guest). The goal is to finish every [MAC] task
first, so the Windows phase is only: build, run, capture evidence, fix what the guest
disagrees with. A task marked **done** met its acceptance check on the Mac.

Gate after every task: `make -C <repo> test` passes with real counts, C is clean under
`-std=c11 -Wall -Wextra -Werror` (except `target/qnx/`), `tsc --noEmit` is clean.

Totals: **32 [MAC]** tasks (28 core, 4 optional in M5) and **12 [WIN]** tasks (11 core,
1 stretch). The profiler is complete after W9; M5 and W11 (the tune loop) are optional.

Status on 2026-11-29: M0 to M3.5 done (26 tasks) and M5.4 done. Open [MAC] work: M3.6 (needs
the QNX-built files from Day 0), W12 (submit), M5.1 to M5.3 (optional). All [WIN] tasks
(W1 to W11, W13) are open. Nothing has been compiled with qcc or run on QNX yet. Security
fixes after review are in: escaped control characters in text output, labeled AI lines in
explain, no shell for speedscope on Windows, a fresh agent in a private directory per record.

### Status on 2026-11-30 (Windows PC, first pass, before the SDP and VMware are installed)

Details and commands: `evidence/host-tests/2026-11-30-windows-wsl.md`.

- The repo now lives at `C:\Users\arvin\Documents\Hackathons\QNX Global Hackathon 2026\ntoflame`
  with a GitHub remote (`origin`, private). The runbook's bundle step (1.4) is not needed.
- **Gate in WSL (Ubuntu 26.04, run in a clone on the Linux filesystem): green and equal to
  the Mac gate.** C 61/61, Node 220 passed and 2 skipped of 222, `tsc` clean, with gcc 15.2
  and with clang 21.1, three runs each. This is where `make test` runs on this PC.
- **Native Windows (Git Bash, Node 22.11): partial by nature.** `tsc` clean. Node 180
  passed, 28 failed, 3 skipped. The 28 are all environment: no host C compiler and no
  `make` (11 tests plus all 12 in `cli.test.ts` need `build/nftarget`, `nfsim`,
  `nflwrite`), and the fake `ssh` used by `remote.test.ts` is a `#!` script Windows cannot
  start (16 tests). Node 22.11 also needs `NODE_OPTIONS=--experimental-strip-types`; the
  repo asks for Node 22.18 or newer.
- Fixed in this pass: LF checkouts on Windows (`.gitattributes`), the QNX stub's
  `pthread_t` on glibc, function order of `nftarget` under gcc, and the spin test.
- **Day 0 follow-up closed (the 70:30 spin test under load).** Root cause: phase ends are
  wall-clock deadlines, so scheduling delays are charged to whichever phase they
  interrupt and `share_a` drifts on a busy machine. Not a workload bug. `nftarget` now
  prints `cycles`, `min_a_ms`, `min_b_ms`, and the test grades those. The same drift can
  show up in P5 on a busy PC; the runbook (4.2) says how to tell.
- WSL's packaged Node (22.22.1 from apt) is built without TypeScript stripping and cannot
  run the tests. Use an upstream Node 22.18+ build. The one used here is in
  `/srv/qnx/ntoflame-tools/` (WSL only, outside the repo).

Open decisions for W6 ("same test counts as on the Mac" on Windows):
1. Run the host gate in WSL and treat native Windows as the place for `ntoflame record`
   over the real `ssh.exe` (recommended; nothing to build), or
2. make the suite pass natively: needs a host C compiler and `make` on Windows, a fake
   ssh that Windows can start, and Node 22.18+. The SDP's qcc only targets QNX.

Still blocked on the SDP and VMware: every [WIN] task (W1 to W11, W13) and M3.6. Nothing
has been compiled with qcc or run on QNX yet.

**Next step:** W1 on the Windows PC (Day 0), once the SDP is installed: load the SDP env,
run `make qnx` and `make qnx-unwind` per `docs/windows-runbook.md` (start at step 1.2 and
skip 1.4; use this checkout).

## M0. Scaffold and QNX probes

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M0.1 | [MAC] done | Repo layout, LICENSE, README draft, `.gitignore`, Makefile, docs | Files exist; `make test` passes (8/8 tests at scaffold time) |
| M0.2 | [MAC] done | Frozen NFL1 contract: `target/include/nfl_format.h` + `host/src/format.ts` | `tests/host/format-parity.test.ts` passes (4 tests) |
| M0.3 | [MAC] done | `probes/nftarget.c`, portable target workload with ground truth | Builds with `-Werror` on the Mac; `tests/target/nftarget.test.ts` passes (4 tests; since 2026-11-30 the spin test grades the 7 ms and 3 ms quanta, not a 0.67 to 0.73 share) |
| M0.4 | [MAC] done | `probes/nfprobe.c`, the QNX probes P1 to P10 (stop rules in `docs/qnx-probes.md`) | Every QNX call it makes is in design.md section 2; compiles in W1 |

## M1. Portable target core

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M1.1 | [MAC] done | `target/src/nfl_writer.c`: encode all five record types | C unit test writes a stream; the TS reader (M2.1) parses it back field for field |
| M1.2 | [MAC] done | `target/src/fpwalk.c`: frame-pointer walk with the checks in design.md section 5 | Unit tests on synthetic stacks: good chain, misaligned rbp, loop, non-exec return, guard-page truncation, bridge from `[sp]`; all flags correct |
| M1.3 | [MAC] done | `target/src/tick.c`: jittered absolute deadlines | Test: 10,000 ticks at 499 Hz, mean period within 1% of 2.004 ms, every period within plus or minus 10%, same seed gives the same sequence |
| M1.4 | [MAC] done | `target/include/nfl_backend.h` + `target/src/sim_backend.c` | Sim backend replays a scripted process (2 threads, RUNNING/REPLY/MUTEX, two modules) |
| M1.5 | [MAC] done | `target/src/sampler.c`: loop, wall/cpu modes, hold policy, stack reuse, drops, END | Sim run of 1,000 ticks: sample counts per state match the script exactly; reused stacks flagged; END totals add up |
| M1.6 | [MAC] done | `target/qnx/procfs.c` + `target/qnx/main.c` written against design.md section 2 | Code review against the API table; every call listed; nothing else under `target/qnx/` (compiled in W5). Unconfirmed assumptions listed in `target/qnx/README.md` |
| M1.7 | [MAC] done | `make test` builds all portable C with `-Werror` and runs the C unit tests | `make test` reports C test counts alongside node test counts |

## M2. Host pipeline

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M2.1 | [MAC] done | `host/src/nfl-read.ts`: bounds-checked parser, skips unknown types, rejects other versions, handles missing END | Round-trip with M1.1 output; fuzz test with 1,000 random truncations never throws anything but a typed error |
| M2.2 | [MAC] done | `host/src/elf.ts`: ELF64 symtab, dynsym, build-id, PT_LOAD | Fixtures built with `clang -target x86_64-unknown-linux-gnu -c` (and `-fPIC -shared` if a linker is available); symbol names and addresses match `nm` style expectations stored in the test |
| M2.3 | [MAC] done | `host/src/symbolize.ts`: load-bias math, `a - 1` for return addresses, build-id check | Unit tests for PIE and non-PIE mappings; mismatch refuses without `--force` |
| M2.4 | [MAC] done | `host/src/fold.ts`: folded stacks plus wait-state leaves | Golden test on a fixture stream: exact folded text; REPLY leaf names the server |
| M2.5 | [MAC] done | `host/src/speedscope.ts` | Output passes a structural check against the spec fields; frame indices valid. Loading it in speedscope by hand is still to do (W6) |
| M2.6 | [MAC] done | `host/src/svg.ts`: own flame graph SVG | Well-formed XML; widths sum to the total; golden file; rendered and reviewed on the Mac (Quick Look) |
| M2.7 | [MAC] done | `host/src/stats.ts`: Wilson interval, seeded bootstrap, median ratio | Wilson matches published values to 4 decimals; bootstrap is deterministic per seed |
| M2.8 | [MAC] done | `host/src/report.ts` + `host/src/diff.ts` | Golden text output; diff flags only changes whose interval excludes zero |
| M2.9 | [MAC] done | `host/src/remote.ts`: ssh wrapper; copies files with `ssh` and `cat` (no scp, no sftp) | Tests with a fake `ssh` on PATH that records arguments; works with paths containing spaces |
| M2.10 | [MAC] done | `host/src/cli.ts`: all commands, `--help`, friendly errors | End-to-end test: fixture `.nfl` to folded, speedscope, svg and report in one run |

## M3. Proof on the Mac, docs, packaging

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M3.1 | [MAC] done | Sim end-to-end: `sampler.c` with a sim script of the spin workload, through the host | Report shows `spin_a` 70% plus or minus 1 point |
| M3.2 | [MAC] done | `scripts/fetch-sources.sh`: pinned SQLite amalgamation and `speedtest1.c` into `third_party/`, hash checked | Script verifies SHA3-256; speedtest1 builds and runs natively on the Mac with `-fno-omit-frame-pointer` |
| M3.3 | [MAC] done | `host/src/ai/client.ts` + `host/prompts/explain.v1.md` + `ntoflame explain` with recorded replies (replay) by default and `--live` | Test runs with no key and no network; prompt version printed in output |
| M3.4 | [MAC] done | README and docs final pass; video storyboard with sim output as placeholder frames | Every command in the README's Mac section runs against `make demo` output |
| M3.5 | [MAC] done | Transfer bundle: `git -C <repo> bundle create ntoflame.bundle --all` | `git clone ntoflame.bundle` on a scratch dir gives a tree where `make test` passes |
| M3.6 | [MAC] | Host tests against a real QNX ELF (review N4), after Day 0 | Copy the QNX-built `nftarget` and one `spin.nfl` into `tests/fixtures/local/`; `tests/host/qnx-elf.test.ts` runs its 2 tests instead of skipping them |

## M4. Windows phase (the profiler is complete after W9)

W1 to W3 run on Day 0, the shared probe day, before the rest of the Windows work. Their
results can change Mac code.

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| W1 | [WIN] | Day 0: SDP env, clone the bundle, `make qnx` (nftarget, nfprobe, ntoflame-agent), `make qnx-unwind` | Binaries in `build/qnx/`; `qcc` warnings fixed in `probes/` and `target/qnx/` |
| W2 | [WIN] | Day 0: `mkqnximage --type=vmware` guest with 2 vCPUs, ssh working | `ssh root@<ip> uname -a` prints QNX 8.0 x86_64; `mkqnximage --options` saved |
| W3 | [WIN] | Day 0: QNX probes P1 to P11 per `docs/windows-runbook.md` | Every `RESULT` line saved to `evidence/probes/`; stop rules decided per `docs/qnx-probes.md`; files for M3.6 copied back |
| W4 | [WIN] | Apply the probe decisions: hold policy default, walker default | One-line default changes, committed with the probe log that justifies each |
| W5 | [WIN] | `make qnx` builds `ntoflame-agent` from `target/qnx/` + `target/src/` | Clean build; agent runs `--help` on the guest |
| W6 | [WIN] | Host on Windows: `npm ci`, `make test`, `ntoflame record` over ssh | Same test counts as on the Mac; one recorded `.nfl` symbolized end to end; speedscope loads its output |
| W7 | [WIN] | Accuracy runs at 2 vCPUs: spin, reply, libc, fsync | Each meets its pass rule in design.md section 6.1; outputs in `evidence/accuracy/2cpu/` |
| W8 | [WIN] | Same at 1 vCPU (VM setting) | Same pass rules; `evidence/accuracy/1cpu/` |
| W9 | [WIN] | SQLite speedtest1 for QNX; wall and CPU profiles; svg and speedscope | Flame graphs in `evidence/demo/` with the filesystem wait leaf visible; shares only, no timings |
| W10 | [WIN] | Record video footage per `docs/video-script.md` (editing happens on the Mac) | Raw clips plus final cut under 3 minutes |
| W11 | [WIN] | (Stretch) tune loop: `demo/tally` on the guest, 12 half-size ablation sessions | Gate log with bootstrap intervals in `evidence/tune/` |
| W12 | [MAC] | Submit on Devpost per `docs/submission-form.md` (browser only) | Submission page live before 2026-12-15 2:00 pm ET |
| W13 | [WIN] | Apply one `ntoflame explain --live` suggestion on the SQLite demo, record again, `ntoflame diff` | The suggested function's share changes with a diff interval that excludes zero; explain output and diff saved in `evidence/demo/`; the reply saved with `--save-reply` so it replays |

## M5. Optional extras (only if time remains)

| # | Tag | Task | Acceptance check |
|---|---|---|---|
| M5.1 | [MAC] | `demo/tally/` with four seeded issues, frozen benchmark and input hash | Benchmark is deterministic; output hash fixed in the repo |
| M5.2 | [MAC] | Tune harness: allowlist, 15 vs 15 alternating runs, seeded bootstrap gate, agent with recorded replies | A replay run accepts the planted fix and rejects a no-op patch |
| M5.3 | [MAC] | `--unwind dwarf` via libunwind-nto with cached accessors (only if P6 shows libc truncation) | Written against `libunwind-nto.h`; compiled in W5 |
| M5.4 | [MAC] done | VS Code: a task that runs `ntoflame view` on the newest `.nfl` | Task JSON documented in the README |

## Schedule

The Windows days follow the shared schedule in the planning repo (review section 8): Day 0
first, then ntoflame gets two days early in the run.

| Dates | Work |
|---|---|
| Nov 28 to Nov 29 | M0 to M3 on the Mac (done) |
| by Dec 3 | Mac gate green; bundle ready |
| Day 0 (first free PC day) | W1 to W3: install, image, probes; copy files back for M3.6 |
| Day 0 evening | Decide hold policy and walker; stop and re-plan if a stop rule fails |
| Windows days 3 and 4 (about Dec 5 and 6) | W4 to W9, W13; record footage (W10) |
| Day 9 | Fresh clone on a clean snapshot; run the README as written |
| Day 10 | Edit the video on the Mac; fill the form |
| Dec 14 | W12 submit, a day early |
