# ntoflame design

ntoflame is a sampling profiler for QNX 8.0 processes, used from the command line. It
records call stacks from a running process through `/proc`, then the host side turns them
into flame graphs (speedscope JSON, folded stacks, or a standalone SVG) and a short text
report. It is not a trace tool and never starts a kernel trace.

The claim is kept narrow on purpose. QNX Momentics already has an Application Profiler,
which needs the IDE and an instrumented or sampled build. What QNX lacks is a
command-line sampler that records full call stacks, can label time spent blocked on
another process, and can show the result as a flame graph or in VS Code. See
`docs/research.md` for the evidence.

Status (2026-11-30): built with qcc and run on a QNX 8.0 guest (QEMU with KVM, inside WSL2
on Windows 11). The probes in `probes/nfprobe.c` settled every open question below; what
they found, and the three places where the result changed this design, are in
`evidence/probes/NOTES.md`. In short: `--hold auto` holds for every fresh stack read, not
only for RUNNING threads (section 4); the agent raises its own priority above the
target's on a one-CPU system; and the one thread the agent itself pushed off a CPU is
recorded as RUNNING (/proc shows it as READY, so the agent picks it by its CPU time; see
the table in section 7 and probe P12), which on one CPU is the only way a target thread is
ever seen running.

## 1. Architecture

```
  QNX guest (x86_64, QEMU/KVM)                  Host (Windows/WSL or Mac)
  ---------------------------                   ---------------------
  target process  <--/proc/<pid>/ctl, as--     ntoflame record   (ssh only)
        ^                                         |
        |  devctl + pread, no ptrace, no trace    v
  ntoflame-agent  -- writes NFL1 file -->      ntoflame symbolize (ELF symtab, build-id)
  (C, ~1 kLOC)                                    |
                                                  v
                                               ntoflame fold | view | svg | report | diff
                                               (TypeScript on Node)
                                                  |
                                                  v  (optional)
                                               ntoflame explain  (Claude, fixture or live)
```

The split is deliberate. The agent on the target does as little as possible: read
registers and a stack window, walk frame pointers, write raw addresses. Everything that
needs symbols, strings or statistics runs on the host, where the debug binaries already
live in the SDP sysroot. This keeps the agent small, keeps its overhead predictable, and
means no symbol tables are loaded on the target.

### 1.1 Target agent (`target/`)

| Path | Portable? | What it does |
|---|---|---|
| `target/include/nfl_format.h` | yes | Frozen NFL1 stream contract (section 3). Done. |
| `target/src/nfl_writer.c` | yes | Encodes header, module, thread, sample, server and end records into a buffer. |
| `target/src/fpwalk.c` | yes | Frame-pointer walk over a stack snapshot plus a map of exec ranges. |
| `target/src/tick.c` | yes | Jittered absolute-time tick schedule (prime rate, plus or minus 10%). |
| `target/include/nfl_backend.h` | yes | The seam: a small table of function pointers (list threads, thread status, registers, read memory, maps, hold, release). |
| `target/src/sampler.c` | yes | The whole sampling loop (modes, hold policy, stack reuse, drops, END) written against `nfl_backend`. |
| `target/src/sim_backend.c` | yes | Test backend: a scripted fake process (threads, states, stacks, maps) so the loop runs on the Mac. |
| `target/qnx/procfs.c` | QNX only | The real backend and the only file that calls QNX APIs: TIDSTATUS, CURTHREAD, GETGREG, MAPINFO, MAPDEBUG, THREADCTL, pread of `as`. |
| `target/qnx/main.c` | QNX only | `ntoflame-agent` entry: options, signals, wiring `procfs.c` into `sampler.c`. |

The portable files are compiled and unit-tested on the Mac with
`clang -std=c11 -Wall -Wextra -Werror`. `target/qnx/` is built only by `make qnx`. Because
the loop is portable and only the backend touches QNX, almost all agent logic is tested
before the Windows phase; what remains for the guest is whether the backend's devctls
behave as documented, which the QNX probes answer first.

Agent loop, one tick:

1. Sleep to the next absolute deadline (`clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`).
2. For each thread (TIDSTATUS iteration, section 2.2):
   - In CPU mode, skip threads not in `STATE_RUNNING` (and `STATE_READY` if `--ready`).
   - If the thread is blocked and its `sutime` and state are unchanged since the last
     tick, reuse its previous stack and set `NFL_SF_REUSED`. This avoids re-reading idle
     threads on every tick.
   - Otherwise, hold it if the hold policy says so (section 4), read registers, read one
     stack window, release it, walk frames, write a SAMPLE record.
3. On `SIGINT`, `SIGTERM`, a duration limit, or the target exiting (`ESRCH`), write the END
   record and exit.

Usage (frozen CLI for the agent):

```
ntoflame-agent -p PID [-r HZ] [-d SECS] [-o FILE] [--mode wall|cpu] [--ready]
               [--hold auto|always|never] [--tid TID ...]
defaults: -r 499, -d 10, -o /tmp/ntoflame.nfl, --mode wall, --hold auto
```

### 1.2 Host CLI (`host/`)

| Command | What it does |
|---|---|
| `ntoflame record <host> -p PID [agent opts]` | Push the agent over `ssh` if it is missing (`cat > path` on the target, not scp: recent OpenSSH scp needs an sftp server the image may not have), run it, copy the `.nfl` back the same way. |
| `ntoflame symbolize FILE.nfl [--sysroot DIR] [--bin DIR]` | Map addresses to functions using ELF `.symtab`, then `.dynsym`; checks the build-id. Writes `FILE.sym.json`. `--sysroot` defaults to `$QNX_TARGET`. Every other command also takes a `.nfl` with the same options and symbolizes on the fly. |
| `ntoflame fold FILE` | Folded stacks (`a;b;c 42`), state leaves included. |
| `ntoflame view FILE` | Writes speedscope JSON and opens it with `speedscope` (npm, MIT). |
| `ntoflame svg FILE` | Standalone interactive SVG flame graph. Our own writer. |
| `ntoflame report FILE` | Top functions by self and total share, with 95% intervals, wait-state summary, run health (drops, sampler CPU). |
| `ntoflame diff A B` | Share change per function with bootstrap intervals; flags only changes whose interval excludes zero. |
| `ntoflame explain FILE` | Optional. Sends the report (not the binary) to Claude and prints suggestions that name a function in the report with its share. Uses recorded replies by default (replay); `--live` calls the API. |

Host files:

| Path | What it does |
|---|---|
| `host/src/format.ts` | TypeScript half of the NFL1 contract. Done; parity-tested against the C header. |
| `host/src/nfl-read.ts` | Streaming NFL1 parser with bounds checks; rejects unknown versions. |
| `host/src/elf.ts` | ELF64 little-endian parser: section headers, `.symtab`, `.dynsym`, `.note.gnu.build-id`, PT_LOAD segments. |
| `host/src/symbolize.ts` | Address to `module!function+off`, with load-bias math (section 3.4). |
| `host/src/fold.ts` | Stacks to folded lines; appends the wait-state leaf label. |
| `host/src/speedscope.ts` | Writes the speedscope "sampled" profile. |
| `host/src/svg.ts` | Flame graph SVG writer. |
| `host/src/stats.ts` | Wilson interval, seeded bootstrap, median ratio. |
| `host/src/report.ts`, `host/src/diff.ts` | Text report and diff. |
| `host/src/remote.ts` | `ssh` wrapper (Windows OpenSSH and macOS); files go over stdin and stdout. |
| `host/src/ai/client.ts` | The one Claude client: replay of recorded replies (default, tests) and live mode. |
| `host/src/explain.ts` | Builds the `explain` input and checks each suggestion against the report. |
| `host/src/html.ts` | Single-file HTML report (`report --html`), with the SVG inlined. |
| `host/prompts/explain.v1.md` | Versioned prompt for `explain`. |
| `host/src/cli.ts` | Argument parsing and command dispatch. |
| `host/bin/ntoflame.ts` | The executable (`ntoflame` in package.json `bin`). |

### 1.3 Why TypeScript on Node for the host

The owner prefers TypeScript, and nothing in the host work needs Python's libraries:

- Function-level symbolization needs only ELF symbol tables. A focused ELF64 parser is
  about 300 lines and is easy to test with objects built by
  `clang -target x86_64-unknown-linux-gnu -c` on the Mac (same ELF layout QNX uses).
  Line numbers are optional and come from `llvm-symbolizer` or the SDP's
  `ntox86_64-addr2line` when present. C++ names go through `c++filt` when present.
- The statistics (Wilson interval, bootstrap of a median ratio) are a few dozen lines with
  a seeded PRNG. numpy would be overkill.
- The same code runs unchanged on the Windows host in the build phase; no virtualenv,
  no `uv` (not allowed by the conventions), no native modules.
- Distribution as an npm package fits the viewer, since speedscope is itself an npm
  package, and the Claude Agent SDK is on npm for the stretch goal.
- Node 22.18+ and 23.6+ strip types natively, so there is no build step: `node host/src/cli.ts`.

Python was rejected because pyelftools and numpy would need a virtualenv on the Windows
host, which adds setup steps to the shortest phase of the project.

## 2. QNX API reference

Every QNX interface the agent or the probe uses, with the page that documents it. All
links are QNX SDP 8.0 docs unless marked. Base for the `prog` pages:
`https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/`.

| API | Used for | Docs |
|---|---|---|
| `/proc/<pid>/ctl`, `/proc/<pid>/as` | devctl target; seekable read of the address space | `process_proc_filesystem.html` |
| `/proc/<pid>/exefile` | Executable path of a process (server names) | `process_proc_filesystem.html` |
| `devctl()` | All procfs commands; returns an errno value, does not set `errno` | `8.0/com.qnx.doc.neutrino.lib_ref/topic/d/devctl.html` |
| `DCMD_PROC_TIDSTATUS` | Per-thread state, ip, sp, stack base and size, priority, last CPU, blocked-on info | `process_DCMD_PROC_TIDSTATUS.html` |
| `procfs_status` / `debug_thread_t` | Result of TIDSTATUS (`<sys/debug.h>`) | `process_Thread_info.html` |
| `DCMD_PROC_CURTHREAD` | Select the thread that GETGREG reads | `process_DCMD_PROC_CURTHREAD.html` |
| `DCMD_PROC_GETGREG`, `procfs_greg` | General registers: `rip`, `rsp`, `rbp` | `process_DCMD_PROC_GETGREG.html` |
| `DCMD_PROC_MAPINFO`, `procfs_mapinfo` | Memory mappings: vaddr, size, flags (`PROT_EXEC`, `MAP_ELF`), offset | `process_DCMD_PROC_MAPINFO.html` |
| `DCMD_PROC_MAPDEBUG`, `procfs_debuginfo` | Path of the object behind a mapping | `process_DCMD_PROC_MAPDEBUG.html` |
| `DCMD_PROC_MAPDEBUG_BASE` | Path and base of the main executable | `process_DCMD_PROC_MAPDEBUG_BASE.html` |
| `DCMD_PROC_THREADCTL`, `procfs_threadctl` | `_NTO_TCTL_ONE_THREAD_HOLD` / `_CONT` (hold one thread), `_NTO_TCTL_NAME` (thread name) | `process_DCMD_PROC_THREADCTL.html` |
| `ThreadCtl()` commands | Meaning of `_NTO_TCTL_*` | `8.0/com.qnx.doc.neutrino.lib_ref/topic/t/threadctl.html` |
| `DCMD_PROC_INFO` | Process info (pid, uid, flags) | `process_DCMD_PROC_INFO.html` |
| `DCMD_PROC_STOP` / `DCMD_PROC_RUN` | Not used by default; documented here as the rejected stop-the-world option | `process_DCMD_PROC_STOP.html`, `process_DCMD_PROC_RUN.html` |
| Thread states (`STATE_*`, `<sys/states.h>`) | Mapped to our NFL_ST_* codes | `process_DCMD_PROC_TIDSTATUS.html` (state list) |
| `SchedGetCpuNum()` | The CPU the agent is on, to recognize the thread it preempted | `8.0/com.qnx.doc.neutrino.lib_ref/topic/s/schedgetcpunum.html` (URL inferred from the docs' naming pattern; the function is declared in the SDP's `sys/neutrino.h`) |
| `ClockCycles()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec` | Cheap timestamps for cost probes | `8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clockcycles.html` |
| `clock_nanosleep()` | Absolute-deadline ticks | `8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clock_nanosleep.html` |
| `clock_gettime()` (`CLOCK_MONOTONIC`, `CLOCK_REALTIME`, `CLOCK_PROCESS_CPUTIME_ID`) | Tick clock, header start time, the agent's own CPU cost | `8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clock_gettime.html` |
| `_syspage_ptr`, `num_cpu` | CPU count for the header | `8.0/com.qnx.doc.neutrino.lib_ref/topic/s/_syspage_ptr.html` |
| `sigaction()` | `SIGINT`/`SIGTERM` stop the agent cleanly (END is still written) | `8.0/com.qnx.doc.neutrino.lib_ref/topic/s/sigaction.html` |
| `pthread_getschedparam`, `pthread_setschedparam` | Probe/agent priority above the target (the agent keeps its policy and goes one above the target's highest thread; `8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_getschedparam.html`) | `8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_setschedparam.html` |
| `ChannelCreate`, `ConnectAttach`, `MsgSend`, `MsgReceive`, `MsgReply` | Only in `nftarget` reply mode, to produce a REPLY-blocked thread | `8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html` |
| Abilities (`PROCMGR_AID_XPROCESS_QUERY`, `_MEM_READ`, `_DEBUG`) | Which procfs access needs which ability | `8.0/com.qnx.doc.security.system/topic/manual/abilities_reference.html` |
| `on -C cpu`, `on -p prio` | Pin target and probe to CPUs; set priority | `8.0/com.qnx.doc.neutrino.utilities/topic/o/on.html` |
| `pidin` | Cross-check thread states and last CPU by hand | `8.0/com.qnx.doc.neutrino.utilities/topic/p/pidin.html` |
| Tickless kernel, `procnto -C` | Timer resolution (1 ms default tick; `ClockPeriod` can no longer set it) | `8.0/com.qnx.doc.qnxsdp.migration/topic/kernel.html`, `8.0/com.qnx.doc.neutrino.utilities/topic/p/procnto.html` |
| libunwind-nto (`unw_nto_create`, `unw_nto_accessors`) | Probed (P8); not used by the agent (section 5) | upstream `libunwind/libunwind`: `include/api/libunwind-nto.h`, `doc/libunwind-nto.tex` |
| libbacktrace (`bt_init_accessor(BT_PROCESS)`, `bt_get_backtrace`) | Probed (P9); not used by the agent (section 5) | `8.0/com.qnx.doc.neutrino.technotes/topic/backtrace_Another_process.html`; discontinued: `relnotes8.0/com.qnx.doc.discontinuation_notice/topic/API.html` |

Documented facts the design relies on:

- TIDSTATUS takes `procfs_status.tid` as input. If that thread is gone it returns the next
  higher tid; past the last thread it fails with `ESRCH`. Thread iteration is therefore
  `tid = 1; loop { TIDSTATUS(tid); tid = result.tid + 1 }` until `ESRCH`.
- `debug_thread_t.flags` has `_DEBUG_FLAG_IPINVAL` ("the instruction pointer isn't valid")
  and `_DEBUG_FLAG_STOPPED`. Samples with IPINVAL keep their state but drop their stack
  and set `NFL_SF_IPINVAL`.
- `nsec_since_block` is documented as "not supported yet, always 0", so blocked durations
  come from sample counts, never from that field.
- Only one process may have a process's `ctl` or `as` open for writing. The agent opens
  `ctl` read-write only when it needs to hold threads; if that fails (a debugger is
  attached) it falls back to read-only and records `--hold never` in the header flags.
- The numeric values of `STATE_*` are not given in the docs. The agent never writes raw
  state numbers; it maps the named constants to NFL_ST_* at compile time.
- Access rules: the same uid has full access. Another uid with only POSIX permissions sees
  only sanitized INFO, MAPDEBUG_BASE and TIDSTATUS. Reading `as` of another uid needs
  `PROCMGR_AID_XPROCESS_MEM_READ`; holding threads needs `PROCMGR_AID_XPROCESS_DEBUG`. The
  agent prints which ability is missing instead of a bare `EPERM`.
- The procfs page warns that `/proc` is a debugging interface and can affect the target's
  performance. We measure our own cost (END record, `sampler_cpu_ns`) and print it.

Open questions, all settled by the QNX probes: whether GETGREG works on a thread that is
running on another CPU without stopping it (P2), and how stale TIDSTATUS's `ip` is for
such a thread (P5).

## 3. Data formats

### 3.1 NFL1 sample stream (target to host)

Binary, little-endian, append-only, written by the agent. The C definition in
`target/include/nfl_format.h` and the constants in `host/src/format.ts` are the contract;
`tests/host/format-parity.test.ts` fails if they drift.

```
header  48 bytes   "NFL1" u16 version u16 mode u32 pid u32 hz u64 start_ns
                   u32 jitter_pct u32 ncpu u32 flags u32 seed u64 reserved
                   (flags: NFL_HF_READONLY, HOLD_AUTO, HOLD_ALWAYS, READY, SIM;
                    seed: the jitter PRNG seed, so the tick sequence can be replayed)
record  u8 type  u8 reserved  u16 length  payload[length]
  MODULE  u64 vaddr u64 size u64 file_offset u32 prot u8[20] build_id  str path
  THREAD  u32 tid  str name
  SAMPLE  u64 t_ns u32 tid u8 state u8 flags u8 priority u8 reserved
          u16 last_cpu u16 nframes i32 blocked_pid i32 blocked_chid u32 reserved
          u64 frames[nframes]            (frames[0] is the ip, outermost last)
  SERVER  u32 pid  str name               (exefile of a pid seen in blocked_pid)
  END     u64 ticks u64 samples u64 dropped u64 elapsed_ns u64 sampler_cpu_ns u64 reserved
str     u16 length, then bytes (no terminator)
```

Rules: records may appear in any order except that the header is first and END is last;
a MODULE is always written before the first sample that points into it; a reader must skip
unknown record types by length (forward compatible) but reject a different version.
A file without an END record is a truncated run: the host still reads it and the report
says so.

### 3.2 Wait-state leaves

For any sample whose state is not RUNNING, the host appends one synthetic leaf frame from
`LEAF_LABELS` in `host/src/format.ts`, for example `[REPLY: waiting on <server>]` (the
server's real name; for file I/O, whichever process serves the filesystem, found in P10) or
`[MUTEX: waiting for a lock]`. `{server}` is the basename of the server's `exefile`, or
`pid N` if unknown. This is the part of the flame graph that a CPU-only sampler cannot
show: time a thread spends blocked in message passing appears under the call that sent the
message.

### 3.3 Output formats

- Folded stacks (Brendan Gregg's `stackcollapse` format): one line per unique stack,
  frames outermost first, separated by `;`, then a space and the count:
  `main;run_test;sqlite3_step;sqlite3VdbeExec 412`.
  Reference: https://github.com/brendangregg/FlameGraph (README, "Stack collapse").
- speedscope file format: JSON with
  `"$schema": "https://www.speedscope.app/file-format-schema.json"`,
  `shared.frames[] = {name, file?, line?}`, and one profile per thread:
  `{type: "sampled", name, unit: "milliseconds", startValue, endValue, samples: number[][], weights: number[]}`
  where each `samples[i]` lists frame indices outermost first. Spec:
  https://github.com/jlfwong/speedscope/blob/main/src/lib/file-format-spec.ts.
  Viewer: `npm i -g speedscope` (MIT), then `speedscope out.speedscope.json`.
- SVG: our own writer, because the reference `flamegraph.pl` and inferno are CDDL-1.0
  licensed and we want Apache-2.0 throughout. The SVG is self-contained (inline script for
  hover and click-to-zoom), uses a fixed warm palette keyed by module, and puts wait-state
  leaves in a cool gray-blue so blocked time reads at a glance.

### 3.4 Symbolization

For each MODULE record the host finds the ELF file: first by path under `--bin` dirs, then
under the SDP sysroot (`$QNX_TARGET/x86_64/...`, for `libc.so.6` and friends). It checks
the 20-byte GNU build-id against the record; on mismatch it warns and refuses unless
`--force`. An address `a` in a mapping with `vaddr` and `file_offset` maps to the ELF
virtual address `a - vaddr + file_offset + (p_vaddr - p_offset of the PT_LOAD segment that
holds file_offset)`. Lookup is a binary search over symbols sorted by address
(`STT_FUNC`, size-aware; zero-size symbols extend to the next symbol). Unresolved
addresses print as `module+0xoff`. Return addresses (frames 1 and up) are looked up at
`a - 1` so a call at the end of a function resolves to the caller, not the next function.

## 4. Stale instruction pointer: probe and fallback

The concern from the review: for a thread that is running on another CPU right now, the
`ip` that TIDSTATUS returns may be the value saved at the thread's last kernel entry, not
where it is now. If so, a CPU-mode profile of a busy thread would be wrong in a way that
looks plausible.

Probe P5 settles it with ground truth. `nftarget spin` runs a worker that spends exactly
7 ms in `spin_a` and 3 ms in `spin_b` in a loop and stores which one it is in, in a global
`g_phase`. The probe samples the worker's `ip` and, immediately after, reads `g_phase`
through `/proc/<pid>/as`. Memory is coherent across CPUs, so `g_phase` is a live reference.
A fresh ip agrees with the phase almost always (the read gap is microseconds, the phases
are milliseconds). A stale ip disagrees about as often as chance, and shows few distinct
values.

Three variants, run back to back:

| Variant | Setup | What it tells us |
|---|---|---|
| A, no hold | target `on -C 1`, probe `on -C 0` | Is a cross-CPU ip live without any intervention? |
| B, hold | as A, but each sample does THREADCTL `ONE_THREAD_HOLD`, read, `ONE_THREAD_CONT` | Does holding force a fresh register save? What does it cost? |
| C, same CPU | target and probe both `on -C 0`, probe SCHED_FIFO priority 60 | With one CPU the target is preempted at each tick, so its state is always saved. |

Two details keep variant B honest. The THREADCTL page does not say the hold has taken
effect when the call returns, so B runs twice: once reading at once, once after polling
TIDSTATUS until the thread leaves RUNNING (capped at 200 microseconds, poll count
recorded). The agent always does the second. And the sampler unwinds from GETGREG's
`rbp`, not only from TIDSTATUS's `ip`, so every sample also grades GETGREG's `rip`
against the phase and checks that the return address at `[rbp+8]` lies in `worker_main`,
the caller of both spin functions. A live ip with a stale frame pointer would give stacks
that look right and are wrong.

Decision rule (pass means, from at least 1000 samples, phase agreement of at least 95%
for both the TIDSTATUS ip and the GETGREG rip, a return address at `[rbp+8]` inside
`worker_main` in at least 95%, and a 70:30 split recovered within 3 points; B is read
from its waiting run):

- A passes: default `--hold auto` never holds. Cheapest path.
- A fails, B passes: `--hold auto` holds only threads whose state is RUNNING, for the
  microseconds of one register and stack read. Blocked threads are never held (their
  saved state is already exact).
- A and B fail, C passes: the agent warns that cross-CPU samples are unreliable on this
  system and recommends pinning target and agent to one CPU (`on -C`), and the docs say
  so plainly. The 1-vCPU accuracy run still stands.
- All fail: the CPU-mode claim is dropped. Wall mode still works for blocked threads
  (their saved state is exact), so the entry narrows to "where your threads wait".

The probe also counts `_DEBUG_FLAG_IPINVAL` samples; any non-zero count is reported.

**Result on QNX 8.0 (2026-11-30, `evidence/probes/NOTES.md`).** A fails (one
sample in four or five is stale). B passes only in its waiting run: a hold that is read at once is
as stale as no hold. C passes. So the second rule applied, and then recording SQLite
widened it: a thread blocked on the disk driver for a fraction of a millisecond can get
its reply and run on between the register read and the stack read, which cut stacks
short. `--hold auto` therefore holds every thread whose stack is read fresh, blocked or
not, and waits until it has stopped. A thread that stays blocked in one place is read
once and reused, so it is held once.

## 5. Stack walking: our own frame-pointer walker

Result of the probes (`evidence/probes/NOTES.md`, "P8 and P9", and
`evidence/probes/unwind-check-2cpu.txt`): both libraries work on QNX 8.0 and walk every
stack of another process to the thread's entry function (300 of 300 each) when the caller
leaves the one write open of `/proc/<pid>/as` to the library. The agent needs that open
itself to pause threads, so it cannot also call them, and neither library is on the
default image. The agent therefore keeps its own walker. What the walker cannot do is
unwind code built without frame pointers: on the same workload built with
`-O2 -fomit-frame-pointer` it reached the entry function in 0 of 300 stacks (average
depth 2), against 300 of 300 for both libraries. Users build with
`-fno-omit-frame-pointer`. The options as they were considered before the probes:

Options considered:

| Option | Verdict |
|---|---|
| QNX libbacktrace (`bt_init_accessor(&acc, BT_PROCESS, pid, tid)`, `bt_get_backtrace`) | Not used. All nine `bt_*` functions are listed as discontinued in QNX 8.0 with libunwind as the alternative, and the 8.0.2 release notes removed their docs. The technote calls it best-effort unwinding by guessing that can SIGSEGV on a corrupt stack. By default it stops the thread for each backtrace. Probed (P9): works (300 of 300 stacks) when the probe's own open of `as` is read-only, but needs the library copied to the guest. |
| libunwind-nto (upstream libunwind) | Not used by the agent. Uses DWARF CFI, so it walks through code built without frame pointers, including libc. But its stock accessors issue CURTHREAD plus GETGREG for every register and open, seek and read `/proc/<pid>/as` for every word, and `unw_nto_create` holds the thread for the whole unwind. Probed (P8): works (300 of 300 stacks, also for code without frame pointers) when it is the only one holding the write open; the agent already holds it, and `libunwind.so` is not on the default image. Writing our own accessors (cached fd, one stack-window read) was the plan if P6 had failed; it passed. |
| Our frame-pointer walker | Primary. One `pread` of the stack window from `sp` up to `stkbase + stksize` (capped at 64 KiB), then a pure in-memory walk. Each step checks: next `rbp` is above the current one and 8-byte aligned, inside the window, and the return address is inside an executable mapping. Stops at the first failure and sets `NFL_SF_TRUNCATED`. |

Known gaps of the frame-pointer walker and how each is handled:

- Leaf functions and libc stubs without a frame: the walker also takes `[sp]` as a
  candidate return address if it lands in executable memory, and marks the sample
  `NFL_SF_BRIDGED`. Probe P6 measures how often walks reach `worker_main` with and without
  bridging, from inside `write()` (libc mode).
- Code built with `-fomit-frame-pointer`: the walk truncates at the first such frame
  (measured: 0 of 300 stacks reach the entry function, `unwind-check-2cpu.txt`). Docs tell
  users to build their own code with `-fno-omit-frame-pointer`. QNX's libc on x86_64 has
  frame pointers (P6), so `--unwind dwarf` was not built.
- Last resort, `--unwind scan`: scan the stack window for words that land just after a
  `call` instruction in executable memory; every such sample is flagged `NFL_SF_SCANNED`
  and the report labels the result approximate.

## 6. Accuracy proof and demo

### 6.1 Accuracy (planted workloads, at 1 and 2 vCPUs)

Planted workloads with known answers, run under the real agent, at 1 vCPU and 2 vCPUs:

| Workload | Truth | Pass |
|---|---|---|
| `nftarget spin` | 70% `spin_a`, 30% `spin_b` | measured share within 3 points; 95% Wilson interval contains 0.70 |
| `nftarget reply` | client is REPLY-blocked on its own server about 95% of the time | at least 90% of client samples carry `[REPLY: waiting on nftarget]` under `client_call` |
| `nftarget libc` | two threads contend for one mutex around `write()` | MUTEX leaves appear under `libc_work`; stacks reach `worker_main` in at least 95% of samples |
| `nftarget fsync` | the worker waits on the filesystem server in `fsync()` | wait leaves name the filesystem server process |
| `nftarget contend` | two threads that never block share one CPU; each thread's own CPU clock says how much of the time it ran | RUNNING share of the two within 3 points of the clocks' share, each thread within 5 |
| `nftarget contend3` | the same with three threads | the same rule |

### 6.2 Demo target: SQLite's own benchmark

The demo is SQLite's `speedtest1.c` (from https://sqlite.org/src/file/test/speedtest1.c),
compiled with the amalgamation (pinned version, fetched into gitignored `third_party/`)
and `-fno-omit-frame-pointer`. It is not a key-value store, it is the workload SQLite's
own developers use for performance work (https://sqlite.org/cpu.html), and it needs no
porting beyond the existing qnx-ports build recipe.

Why SQLite and not zstd: zstd is pure CPU, so its hotspots would look the same on any OS
and the profile would teach nothing about QNX. SQLite does real file I/O, and on QNX file
I/O is message passing to a filesystem server process. A wall-mode profile therefore
shows both halves: CPU time in the VDBE and B-tree code, and time blocked in `REPLY`
under `unixSync` / `fsync` waiting on the filesystem server. The demo's point is that one
picture shows both, with the server named.

We publish only shares within a profile (for example "41% of wall time is waiting on the
filesystem server under unixSync"), never absolute timings or comparisons with other
systems, so nothing we publish is a QNX performance evaluation.

## 7. Failure modes

| Failure | Detection | Behavior |
|---|---|---|
| Target exits during a run | TIDSTATUS or pread returns `ESRCH` | Write END, exit 0, report says "target exited after N s". |
| Threads created or destroyed | TIDSTATUS next-higher rule | New tids get THREAD records on first sight; gone tids just stop appearing. |
| Thread blocked, not running | state is not RUNNING | Saved registers are exact; never held; stack reused if `sutime` and state are unchanged. |
| `ctl` already open for write (debugger) | `open(O_RDWR)` fails | Read-only fallback, `--hold never`, warning printed and flagged in header. |
| Missing ability / other uid | `EPERM` on open or devctl | Message names the missing ability (section 2) and the fix (run as the target's user, or grant it). |
| Stack window crosses a guard page | `pread` fails or is short | Halve the window down to 4 KiB and retry once; else sample with ip only, `NFL_SF_TRUNCATED`. |
| `IPINVAL` set | flags bit | Keep state, drop frames, `NFL_SF_IPINVAL`; count in END. |
| Corrupt or foreign frame chain | walker checks (monotonic, aligned, exec) | Stop the walk; never follow an unchecked pointer; no crash possible since all reads are from our own buffer. |
| Agent falls behind the tick rate | deadline already passed | Skip the missed ticks, count them as `dropped`; report shows the drop rate. |
| Agent perturbs the target | `sampler_cpu_ns` in END | Report prints agent CPU as a share of one CPU; docs advise pinning the agent with `on -C`. |
| Target never blocks and has the agent's priority | agent gets the CPU only at time-slice ends (measured on one vCPU: 379 of 9,977 ticks, `evidence/probes/priority-1cpu.txt`) | On one CPU the agent raises itself one above the target's highest thread; if that is refused it says so. With more CPUs it finds a free one and leaves its priority alone: raising it there did not lose samples but skewed the split between two busy threads (57.6% and 42.5% against their own CPU clocks' 48.3% and 45.8%; `evidence/probes/priority-2cpu.txt`). `--priority N` forces a level. |
| The agent preempts the thread it wants to sample | it is found READY, not RUNNING (measured in CPU mode on one vCPU: 0 samples in 20 s). /proc cannot tell the thread that was running from one waiting for the CPU: `flags`, `tid_flags`, syscall, why, what and priority were identical in 3,000 of 3,000 ticks (probe P12, `evidence/probes/p12-preempt-1cpu.log`). Only the CPU time differs | The states of all threads are taken first, before any is paused. Among READY threads whose CPU time moved since the previous tick and that last ran on the agent's CPU (`SchedGetCpuNum()`), at most one is recorded as RUNNING: the highest priority, then the one not chosen at the previous tick. CPU mode always; wall mode on one CPU or with a raised priority. P12 on one vCPU: the right thread in 1.000 of 3,000 ticks, the other in 0.000 (marking every thread that moved marked the other one too in 0.497). Graded with a known answer: two workers on one CPU, 50.0% measured against 49.1% by their own CPU clocks (`evidence/accuracy/1cpu/summary.md`). Three threads: 33.3% against 32.8% (1 vCPU), 33.1% against 32.7% (2 vCPUs, one thread 3.0 points off its own clock's share); more than three have not been run. |
| Stripped or mismatched binary on host | no symtab, or build-id differs | `.dynsym` fallback, then `module+0xoff`; build-id mismatch refuses unless `--force`. |
| Truncated `.nfl` (agent killed, disk full) | no END record | Host reads what is there and labels the report "truncated". |
| Periodic workload locks onto the tick | fixed-rate sampling bias | Prime default rate (499 Hz) plus or minus 10% jitter per tick, seeded and recorded in the header. |

Tick rate note: the QNX 8.0 kernel is tickless and timers default to 1 ms resolution
(`procnto -C`). 499 Hz keeps each tick about 2 ms apart, well clear of the resolution,
and is prime so it does not line up with 1, 5 or 10 ms periodic work.

## 8. AI: `explain` (cheap) and the tune loop (stretch)

There is one Claude client module, `host/src/ai/client.ts`. It has two modes:

- Replay (the default, and the only mode in tests): requests are matched to recorded
  replies in `tests/fixtures/ai/` by a hash of the prompt name, version, system prompt
  and input. `--replies DIR` points at another folder; `--save-reply` records a live reply.
- Live mode: used only when `ANTHROPIC_API_KEY` is set and `--live` is passed. Default
  model `claude-opus-5-5`, overridable with `--model`.

Prompts live in versioned files (`host/prompts/explain.v1.md`, `host/prompts/tune.v1.md`);
the prompt version is written into every output.

`ntoflame explain` sends only the text report and folded stacks (never binaries or
source) and prints ranked suggestions, each tied to a function and its share. Each
suggestion is checked in code before it is shown: the function must be in the report,
the quoted share must be within 1 point of the report's, and a "cpu" suggestion must not
name a wait leaf. Suggestions that fail are listed separately with the reason. The
review asked for one suggestion applied and confirmed by `ntoflame diff` with an interval
that excludes zero; that is task W13 in the build plan.

The tune loop is a stretch goal. The profiler alone is a complete entry. If built:

- Benchmark target: a small non-key-value demo app, `demo/tally/` (a record aggregator
  that parses, groups and sums CSV records), with four seeded performance issues. The
  benchmark and its input are frozen and hashed before any agent run.
- Each experiment: the agent proposes one patch to files in a read-only-checked allowlist,
  the harness builds it, checks the output hash is unchanged, then runs baseline and
  patched builds alternately, 15 runs each.
- Accept a patch only if a seeded bootstrap (10,000 resamples) of the median-time ratio
  baseline/patched has a 95% lower bound above 1.05.
- Ablation, half size: 12 sessions, 6 where the agent sees the ntoflame profile and 6
  where it sees only the source and the benchmark time, 8 experiments each. Report seeded
  issues found and accepted speedup per arm, with intervals. With 6 per arm this is
  evidence, not proof, and the write-up says so.

## 9. Rules this design follows

- No kernel trace, ever. ntoflame is a sampling profiler with flame graphs.
- No QNX SDK headers, libraries, images or keys in the repo; fetched upstream sources go
  in gitignored `third_party/`.
- No published QNX performance evaluations: only shares inside a single profile, never
  timings or comparisons. Probe P7 cost numbers are internal and stay out of `evidence/`.
- No code shared with the author's other hackathon entries.
