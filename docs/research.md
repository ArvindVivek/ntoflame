# ntoflame research notes

Collected 2026-11-28 on the Mac, before any QNX hardware or VM was available. Each claim
is marked **verified** (read at the URL given) or **inferred** (reasoned from verified
facts, to be confirmed on the QNX guest).

## 1. Whitespace: is anyone else building this?

### GitHub (verified, 2026-11-28)

- Search: repositories matching `qnx` created on or after 2026-10-01 (the hackathon
  window). 638 results; the 200 most recent were read by name and description.
- None of the 200 records call stacks or renders a flame graph.
- The nearest projects are trace or IPC tools: `Torpedas/qnxscope`, `qnx-pulsestudio`,
  `qnx-ipcbench`, `pulseguard-rt`, `tickwarden`. They read kernel trace events or measure
  message-passing latency. None samples stacks.
- Older: `c6supper/qnx_profiler` (2022) is an empty repository.

### Devpost (verified, 2026-11-28)

| Search on devpost.com | Results | Relevant |
|---|---|---|
| `qnx flame graph` | 0 | none |
| `qnx speedscope` | 0 | none |
| `qnx flame` | 1 | not a profiler |
| `qnx profiler` | 19 | all trace or latency tools (for example qnxscope, qnx-rt-watch, qnx-top, kevscope); no stack sampling |

Conclusion (inferred): a command-line stack sampler with flame graphs and wait-state
leaves is open ground in this hackathon. The risk is that a trace-based tool looks
similar at a glance. The pitch must lead with the flame graph picture, not the word
"profiler".

## 2. What QNX already offers (be fair to it)

- **Momentics Application Profiler** (verified): part of the IDE. It supports sampling and
  instrumented builds. The 8.0 docs say that in sampling mode call stacks "may not be
  available". It has no command-line front end, no flame graph, and its results are shown
  only in the Eclipse-based IDE.
- **System Profiler / tracelogger** (verified): kernel event tracing. Powerful, but it is a
  trace, it is heavy on a loaded system, and it does not show user call stacks.
- **pidin** (verified): shows thread states and what each thread is blocked on at one
  instant. No history, no stacks.

The claim we make: "QNX has no command-line sampling profiler that records call stacks and
draws flame graphs." We never say "QNX has no profiler".

## 3. Evidence that people need this

| Source | What it shows |
|---|---|
| `ra_prof.c` (public source, still online) | Comment: "WHY NOT tracelogger: ... a full kernel trace spikes system load enough for the HU watchdog to reset the box". Someone wrote their own sampler because tracing was too heavy on an automotive head unit. |
| A public QNX toolkit README | "QNX Application Profiler. Currently there is no UI for showing the results." |
| Tracy profiler feature matrix (https://github.com/wolfpld/tracy, manual) | QNX column: no call stacks, no call stack sampling, no context switches. |
| QNX 8.0 Application Profiler docs | In sampling mode, call stacks "may not be available". |
| Stack Overflow 76629059 (2023) | A user asking how to profile a QNX process outside the IDE. |
| Stack Overflow 29974306 | Same question, older; answers point only to the IDE. |
| OpenQNX forum, 2004 (https://forums.openqnx.com/t/topic/38233) | A QNX staff member explains why the sampling profiler has no call paths. The gap is twenty years old. |

## 4. QNX 8.0 APIs (verified unless marked)

Full table with URLs: `docs/design.md`, section 2. Key findings:

- `/proc/<pid>/` has `as`, `ctl`, `cmdline`, `exefile`, `mappings`, `pmap`, `vmstat`. All
  devctls go to `ctl`. `as` is seekable, so one `pread` reads a stack window.
- `DCMD_PROC_TIDSTATUS` returns `debug_thread_t` (= `procfs_status`) for one thread: `ip`,
  `sp`, `stkbase`, `stksize`, `state`, `priority`, `last_cpu`, `sutime`, and the `blocked`
  union (for SEND and REPLY: `connect.pid`, `connect.chid`, so we can name the server).
  If the requested thread is gone it returns the next higher one; past the end, `ESRCH`.
- `nsec_since_block` is documented as "not supported yet, always 0".
- `DCMD_PROC_CURTHREAD` + `DCMD_PROC_GETGREG` read `rip`, `rsp`, `rbp`. The docs do not
  say whether the thread must be stopped. **Open: probe P2.**
- `DCMD_PROC_THREADCTL` with `_NTO_TCTL_ONE_THREAD_HOLD` / `_CONT` holds a single thread.
  libunwind-nto uses exactly this (`src/nto/unw_nto_create.c`).
- Abilities: `PROCMGR_AID_XPROCESS_QUERY` (read /proc except `as`),
  `PROCMGR_AID_XPROCESS_MEM_READ` (read `as`), `PROCMGR_AID_XPROCESS_DEBUG` (write `as`
  and `ctl`). Root needs them too for processes of other users.
- The kernel is tickless in 8.0; `ClockPeriod()` can no longer change the tick; timer
  resolution defaults to 1 ms (`procnto -C`).
- `mkqnximage` (verified, `8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html`)
  builds the guest image (`--type=vmware` or `--type=qemu`; this project ended up on
  `--type=qemu` under WSL2, see `docs/windows-runbook.md`), creates users `root`,
  `qnxuser`, `user1`..`user6` with password equal to the name, supports `--ssh-ident` and
  `--getip`, and has a `--secure-procfs=yes` option. **Risk: a secure-procfs image may
  restrict what our agent can read. Build the image without it and record
  `mkqnximage --options` in the evidence.**

### libbacktrace versus our own walker (verified)

- QNX 8.0 discontinuation notice
  (https://www.qnx.com/developers/docs/relnotes8.0/com.qnx.doc.discontinuation_notice/topic/API.html)
  lists all nine `bt_*` functions as discontinued, alternative "libunwind". The 8.0.2
  release notes say their docs were removed.
- The technotes that remain
  (`8.0/com.qnx.doc.neutrino.technotes/topic/backtrace.html`, `backtrace_Another_process.html`)
  call the library unsupported and its unwinding a best-effort guess; a corrupt stack can
  cause SIGSEGV. By default `bt_get_backtrace` on another process stops the thread;
  `BTF_LIVE_BACKTRACE` skips that.
- Upstream libunwind has a QNX remote back end, libunwind-nto
  (`include/api/libunwind-nto.h`, `doc/libunwind-nto.tex`, `src/nto/`). `unw_nto_create`
  holds the thread; `unw_nto_destroy` continues it. Its stock accessors are slow (a
  devctl per register read, an open/seek/read per memory word).

Decision: our frame-pointer walker is primary, libunwind-nto with custom accessors is the
fallback for code without frame pointers, libbacktrace is not used. Reasoning in
`docs/design.md`, section 5.

## 5. Output formats (verified)

- speedscope file format: schema https://www.speedscope.app/file-format-schema.json,
  TypeScript spec https://github.com/jlfwong/speedscope/blob/main/src/lib/file-format-spec.ts.
  speedscope 1.25.0 on npm, MIT. It also imports folded stacks directly.
- Folded stacks: https://github.com/brendangregg/FlameGraph, frames outermost first,
  `;`-separated, then a space and a count.
- Licenses: `flamegraph.pl` and inferno are CDDL-1.0, so we write our own SVG; d3-flame-graph
  is Apache-2.0 if we ever need an HTML view.

## 6. Demo workload (verified)

- SQLite `speedtest1.c`: https://sqlite.org/src/file/test/speedtest1.c. SQLite's own
  performance method uses it: https://sqlite.org/cpu.html.
- Amalgamation download: https://sqlite.org/download.html. Pin the version in
  `scripts/fetch-sources.sh` and record the SHA3-256 from the download page.
- QNX ports (`qnx-ports/build-files` on GitHub) has recipes for both sqlite and zstd, so
  either builds on QNX 8.0 without porting work.

## 7. Market size (analyst figures are estimates)

| Figure | Source | Status |
|---|---|---|
| QNX in "more than 275 million vehicles" | BlackBerry Q4 FY26 results, 2026-04-09, https://www.sec.gov/Archives/edgar/data/1070235/000107023526000029/q4fy26ex-991.htm | verified (company statement) |
| QNX FY2026 revenue $268.0M, up 14%; Q4 $78.7M | same filing | verified |
| QNX royalty backlog about $950M | search-result summary of the earnings call | unverified |
| FY2027 QNX revenue guidance $290M to $307M | earnings call summary | unverified |
| Application performance monitoring market about $8.5B to $9.4B (2025) | Fortune Business Insights $9.42B, IMARC about $8.5B, SNS Insider $9.31B | analyst estimates |
| Embedded software market about $20B to $21B (2025) | GMI about $21B, Fortune Business Insights $19.97B | analyst estimates |

How we use this: one sentence in the submission ("QNX runs in more than 275 million
vehicles, and its developers still lack a command-line way to see where a process spends
its time"). The analyst numbers stay in this file; they are estimates and the pitch does
not need them.
