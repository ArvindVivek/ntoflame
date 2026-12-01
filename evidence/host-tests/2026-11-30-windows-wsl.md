# Host tests on the Windows PC: native Windows, WSL, and the Mac gate

Date: 2026-11-30. Repo at `e8a5f6b` (the last code commit of this pass). No QNX SDP and
no VMware on the PC yet, so nothing here involves qcc or a QNX guest.

Everything in the Windows and WSL columns was run in this session. The Mac column is the
gate recorded on 2026-11-29 and was not rerun.

## Counts

| Suite | Mac (recorded) | WSL, gcc 15.2 | WSL, clang 21.1 | Native Windows |
|---|---|---|---|---|
| C unit tests (`build/ctests`) | 61 of 61 | 61 of 61 | 61 of 61 | not run: no C compiler, no `make` |
| QNX syntax check (`make qnx-syntax`) | clean | clean (after the stub fix) | clean (after the stub fix) | not run: no C compiler |
| Node tests | 220 passed, 2 skipped, of 222 | 220 passed, 2 skipped, of 222 | 220 passed, 2 skipped, of 222 | 180 passed, 28 failed, 3 skipped, of 211 counted |
| `tsc --noEmit` | clean | clean | clean | clean |
| `make test` exit code | 0 | 0, three runs of three | 0, three runs of three | not run |

The 2 skipped tests are the same everywhere: `tests/host/qnx-elf.test.ts` waits for a
qcc-built `nftarget` and a QNX recording in `tests/fixtures/local/` (task M3.6).

## Environments

| | WSL | Native Windows |
|---|---|---|
| OS | Ubuntu 26.04 on WSL2, kernel 6.6.87.2, 24 logical CPUs, run as root | Windows 11 Home 10.0.26300, Git Bash |
| Node | 22.23.5 from nodejs.org (checksum verified), in `/srv/qnx/ntoflame-tools/` | 22.11.0 |
| C | gcc 15.2.0 and clang 21.1.8, GNU Make 4.4.1 | none found (no gcc, clang, cl, make) |
| Checkout | clone on the Linux filesystem, `/srv/qnx/ntoflame` | the working repo, under a path with spaces |

Commands. WSL: `npm ci`, `scripts/fetch-sources.sh`, then `make clean && make test CC=gcc`
and the same with `CC=clang`. Windows: `npm ci`, `npm run typecheck`, and
`NODE_OPTIONS="--experimental-strip-types --disable-warning=ExperimentalWarning" npm test`.

## Differences found, and what was done

1. **CRLF checkouts on Windows (fixed, `63d01fb`).** Git for Windows with
   `core.autocrlf=true` checked every text file out with CRLF. 10 golden-file tests failed
   (diff, fold, html, report, svg), and so did the 2 explain replay tests, because the
   prompt's bytes are hashed to find the recorded reply. `.gitattributes` now forces LF.
   Windows Node went from 168 passed and 40 failed to 180 passed and 28 failed.
2. **Node version on Windows (not changed).** `package.json` asks for Node 22.18 or newer,
   which runs `.ts` files directly. The PC has 22.11.0, where plain `npm test` fails all 20
   test files with `ERR_UNKNOWN_FILE_EXTENSION`. With `--experimental-strip-types` in
   `NODE_OPTIONS` the tests run. Installing Node 22.18+ removes the need for the flag.
3. **Ubuntu's packaged Node cannot run the tests (worked around).** `nodejs`
   22.22.1 from apt reports `process.features.typescript` as `false`, and
   `--experimental-strip-types` does not help. The upstream build was used instead.
4. **QNX stub `pthread_t` on glibc (fixed, `538bef9`).** `tests/qnxstub/sys/types.h`
   defined `pthread_t` as `int` behind macOS's `_PTHREAD_T` guard. glibc has no such guard,
   so `make qnx-syntax` stopped with "conflicting types for pthread_t" on Linux under both
   compilers. The stub now leaves glibc's `pthread_t` (already an integer) alone.
5. **Function order under gcc (fixed, `cf3a0a7`).** The host build of `nftarget` did not
   pass `-fno-toplevel-reorder -fno-reorder-functions`. gcc 15 placed `spin_b` before
   `spin_a`, and the info-file test failed with "range spin_b is empty". The Makefile now
   adds the two flags when the compiler accepts them (gcc does, clang does not need them).
   The qcc build always had them.
6. **Spin test under load (fixed, `e8a5f6b`).** See the next section.
7. **Third skip without fetched sources.** `tests/host/sources.test.ts` skips one test until
   `scripts/fetch-sources.sh` has run. It was run in WSL (both SHA3-256 checks passed, and
   `make sqlite` built `speedtest1` with gcc), which gives 220 passed and 2 skipped. It was
   not run on native Windows, hence 3 skipped there.

## The 28 native Windows failures

All 28 come from the environment. None is a wrong result from ntoflame's own code.

| Count | Where | Cause |
|---|---|---|
| 16 | `tests/host/remote.test.ts` | The fake `ssh` is `tests/host/helpers/fake-ssh.mjs`, a `#!/usr/bin/env node` script. Windows cannot start it (`spawn UNKNOWN`). The fake also runs remote commands with a local `sh -c`. |
| 4 | `tests/target/nftarget.test.ts` | `build/nftarget` does not exist: no C compiler |
| 4 | `tests/host/sim-e2e.test.ts` | `build/nfsim` does not exist |
| 3 | `tests/host/roundtrip.test.ts` | `build/nflwrite` and `build/nfsim` do not exist |
| 1 | `tests/host/cli.test.ts` | The file stops at import because `build/nfsim` is missing. Its 12 tests are not counted, which is why the total is 211 and not 222 |

Not verified on native Windows, as a result: the C code, the ssh wrapper, and the
command-line end-to-end tests. The real `ssh.exe` path can only be tried with a guest.

## Spin test: root cause and load runs

The Day 0 follow-up was "the 70:30 spin test failed once on the Mac under full-suite load".
The old test ran `nftarget spin -t 0.5` once and required `share_a` in 0.67 to 0.73.

**Root cause.** The worker spins in `spin_a` until a wall-clock deadline 7 ms ahead, then
in `spin_b` until one 3 ms ahead, and adds up the wall-clock time of each phase. When the
scheduler takes the worker off the CPU and the delay runs past a deadline, the whole
delay is charged to the phase it interrupted. Over 0.5 s (at most 51 rounds) those
delays do not average out. The printed `share_a` is the true wall-clock split, which is
what a sampler would see, so `nftarget` is correct. The test's claim that the split never
drifts more than 3 points was wrong for a busy machine.

Measured with an instrumented copy of `nftarget` (clang build, 0.5 s runs):

| Condition | Rounds delayed more than 0.1 ms | Time past the deadlines | `share_a` |
|---|---|---|---|
| idle, 3 runs | 0 | under 0.05 ms in total | 0.7000 each |
| 24 busy loops, 8 runs | 13 to 37 of 38 to 50 | 10 to 162 ms | 0.660 to 0.711 |
| 48 busy loops, 8 runs | 30 to 44 of 37 to 44 | 71 to 145 ms | 0.618 to 0.724 |
| 96 busy loops, 8 runs | 30 to 43 of 27 to 41 | 102 to 249 ms | 0.647 to 0.789 |

**Reproduced with the old test.** In WSL the first two `make test` runs failed on it
(`share_a` 0.6437 with gcc, 0.6526 with clang). Then, `npm test` ten times per condition:

| Condition | Old test (`538bef9`) | New test (`e8a5f6b`) |
|---|---|---|
| nothing else running | 10 of 10 suite runs green | 10 of 10 |
| beside 48 busy loops | 4 of 10 green; the spin test failed 6 times (0.61, 0.6386, 0.7368, 0.7648, 0.8035, 0.8239) | 10 of 10 |
| beside 96 busy loops | not run | 10 of 10 |
| 3 suites at once, 4 rounds | not run | 12 of 12 |

No other test failed in any of these runs.

**The change.** `nftarget` now also prints `cycles N min_a_ms X min_b_ms Y`: the number of
completed rounds and the shortest `spin_a` and `spin_b` phase. The test checks, on every
run, that no phase ended before its deadline and that the totals are at least the quanta
times the round count. It passes when the shortest phases are 7 ms and 3 ms within 2%,
which is the 70:30 split as coded. A run in which every round of one kind was delayed
says nothing about the workload, so the test repeats it, up to 5 times. Repeats needed:
none when idle or with 3 suites at once; 2 of 10 suite runs beside 48 busy loops (2
attempts at most); 6 of 10 beside 96 busy loops (4 attempts at most). So the limit of 5
has little room at 4 times more busy loops than CPUs, and plenty below that.

What the new test no longer checks: that the wall-clock share is near 0.70 on the test
machine. That was never a property of the code.

**What this means on QNX (inferred, not tested).** P5 and the accuracy runs require a
sampled `share_a` in 0.67 to 0.73. If the PC is busy and the guest's vCPU is descheduled,
or the probe preempts the target (variant C), the true split moves the same way and P5
can fail on the share alone. The runbook (step 4.2) now says to compare with the `truth`
line and its `min_a_ms` and `min_b_ms` before deciding.
