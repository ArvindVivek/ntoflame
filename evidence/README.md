# Evidence

Every number this project quotes is in a file under this folder, with the command that
produced it.

**Where the numbers come from.** A QNX 8.0.0 x86_64 guest built with `mkqnximage
--type=qemu`, running under QEMU 10.2.1 with KVM, inside WSL2 (Ubuntu) on a Windows 11 PC.
KVM in WSL2 is nested under Hyper-V. There is no QNX hardware and no VMware in this
project. The runs committed on 2026-11-30 were taken while four other QNX guests were
building and testing on the same PC, so they are development numbers; the command for a
run on a quiet machine is in `docs/windows-runbook.md` section 7. Each result folder has a
`setup.txt` or a header naming the guest, the CPU count, the QEMU version, the date and
the commit.

**What is published.** Shares of samples within one recording, with 95% ranges, and
counts. No timings of QNX and no comparisons with other systems. The probe's cost-per-call
figures (P7) stay in `evidence/raw/`, which is gitignored along with the raw `.nfl`
recordings.

| Folder | Contents | Produced by |
|---|---|---|
| `probes/` | Logs and CSVs of the checks P1 to P11 at 2 vCPUs and 1 vCPU, the image options, and `NOTES.md`: the results table, what each result decided, and what QNX did differently from what the code first assumed | `scripts/qnx-probes.sh` |
| `probes/hold-modes-2cpu.txt` | Stacks cut short with no holds, RUNNING-only holds and all holds, on SQLite | `ntoflame record --hold <mode>`, as the file says |
| `probes/sink-buffer-2cpu.txt` | Ticks skipped before and after the agent buffered its output in memory | `scripts/qnx-accuracy.sh` |
| `probes/priority-1cpu.txt` | Ticks skipped on one CPU before and after the agent raised its priority | `scripts/qnx-accuracy.sh` |
| `accuracy/2cpu/`, `accuracy/1cpu/` | Planted workloads with known answers, recorded by the real agent: `summary.md` (the graded table), and per workload the report, folded stacks, flame graph, the agent's summary line and the target's own truth line | `scripts/qnx-accuracy.sh evidence/accuracy/<n>cpu 20` |
| `demo/` | SQLite's `speedtest1` on QNX in wall mode and CPU mode: report, folded stacks, SVG, HTML and speedscope files | `scripts/qnx-demo.sh` |
| `host-tests/` | Host test counts per platform, and the record made from native Windows over `ssh.exe` | `make test` in WSL; the commands in each file |

Related, outside this folder: `media/` holds copies of the flame graphs for the
submission page, and `video/clips/` holds terminal recordings of the main flows with
plain-text transcripts.
