# Evidence

Every number this project quotes is in a file under this folder, with the command that
produced it.

**Where the numbers come from.** A QNX 8.0.0 x86_64 guest built with `mkqnximage
--type=qemu`, running under QEMU 10.2.1 with KVM, inside WSL2 (Ubuntu) on a Windows 11 PC.
KVM in WSL2 is nested under Hyper-V. There is no QNX hardware and no VMware in this
project. The runs committed here were made on 2026-12-01 by `scripts/qnx-rerun-all.sh`
(`docs/windows-runbook.md` section 7) with one guest running and nothing else on the PC:
a quiet machine, QNX 8.0 under QEMU 10.2.1 with KVM inside WSL2, nested under Hyper-V.
Earlier runs (2026-11-30 and 2026-12-01 morning), taken while other QNX guests were
building and testing on the same PC, were replaced by them. What was not rerun is listed
under "Kept as dated records" below. Each result folder has a
`setup.txt` or a header naming the guest, the CPU count, the QEMU version, the date and
the commit.

**What is published.** Shares of samples within one recording, with 95% ranges, and
counts. No timings of QNX and no comparisons with other systems. The probe's cost-per-call
figures (P7) stay in `evidence/raw/`, which is gitignored along with the raw `.nfl`
recordings.

| Folder | Contents | Produced by |
|---|---|---|
| `probes/` | Logs and CSVs of the checks P1 to P12 at 2 vCPUs and 1 vCPU, the image options, and `NOTES.md`: the results table, what each result decided, and what QNX did differently from what the code first assumed | `scripts/qnx-probes.sh` |
| `probes/hold-modes-2cpu.txt` | Stacks cut short with no holds, RUNNING-only holds and all holds, on SQLite | `ntoflame record --hold <mode>`, as the file says |
| `probes/sink-buffer-2cpu.txt` | Ticks skipped before and after the agent buffered its output in memory | `scripts/qnx-accuracy.sh` |
| `probes/priority-1cpu.txt` | Ticks skipped on one CPU before and after the agent raised its priority | `scripts/qnx-accuracy.sh` |
| `probes/priority-2cpu.txt` | On 2 CPUs, the agent's priority left alone against raised: spin, SQLite and two threads sharing a CPU against their own CPU clocks | `scripts/qnx-priority-check.sh` |
| `probes/unwind-check-2cpu.txt` | libunwind-nto, libbacktrace and the agent's frame-pointer walker on a target with and without frame pointers (why P8 and P9 first showed 0 stacks) | `scripts/qnx-unwind-check.sh` |
| `probes/agent-check.txt` | The agent's integrity check by `sha256sum`, `openssl` and read-back, each accepting an unchanged copy and refusing a changed one | `node scripts/qnx-verify-check.ts` |
| `probes/target-exit-before.txt`, `target-exit-2cpu.txt` | A target that exits while recorded: the hang that was found and the check that it is fixed (one thread, two threads, speedtest1) | `scripts/qnx-exit-check.sh` |
| `accuracy/2cpu/`, `accuracy/1cpu/` | Planted workloads with known answers, recorded by the real agent: `summary.md` (the graded table), and per workload the report, folded stacks, flame graph, the agent's summary line and the target's own truth line | `scripts/qnx-accuracy.sh evidence/accuracy/<n>cpu 20` |
| `demo/` | SQLite's `speedtest1` on QNX in wall mode and CPU mode: report, folded stacks, SVG, HTML and speedscope files | `scripts/qnx-demo.sh` |
| `explain/` | The live `ntoflame explain` flow on SQLite: the profile the model was shown, the saved reply (replayable with no key), the suggestions, the one that was applied, and the before and after diff of two whole runs. `first-attempt-20s/` is the first try, kept with the reason it was redone | `scripts/qnx-explain-live.sh` |
| `defects/` | Why two of the four "after" runs of the explain demo were 20 s longer: `after_bimodal_root_cause.txt` (cause, table of 13 pairs, what was ruled out), the raw timing lines of 69 runs (`bimodal_*.txt`), nine repeated pairs, scripts `scripts/qnx-bimodal-*` | `scripts/qnx-bimodal-check.sh`, `-rec.sh`, `-load.sh`, `-pairs.sh`, `-mempress.py` |
| `explain-rerun/`, `explain-rerun-2/`, `-3/`, `-4/` | The same before and after, recorded four times on the quiet machine (the first by `scripts/qnx-rerun-all.sh`, the others by hand with the same script, after the fix to the wait for `speedtest1` to exit): the pairs the docs quote | `scripts/qnx-rerun-all.sh` (`EXPLAIN_OUT=evidence/explain-rerun scripts/qnx-explain-live.sh before`, then `after`) |
| `explain-repeat/` | A second before and after from 2026-12-01 (busy PC), kept as a dated record | `EXPLAIN_OUT=evidence/explain-repeat scripts/qnx-explain-live.sh before`, then `after` |
| `tune/` | The tune loop on the guest: two recorded sessions (replay, seeded), and `ablation/`, the reduced live comparison of an agent with and without the profile | `scripts/qnx-tune.sh`, `scripts/qnx-tune-ablation.sh`; `docs/tune.md` |
| `host-tests/` | Host test counts per platform, and the record made from native Windows over `ssh.exe` | `make test` in WSL; the commands in each file |

Related, outside this folder: `media/` holds copies of the flame graphs for the
submission page, and `video/clips/` holds terminal recordings of the main flows with
plain-text transcripts.
