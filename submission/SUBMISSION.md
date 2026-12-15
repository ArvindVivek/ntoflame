# Submission: ntoflame (YouTube and Devpost)

Copy each field into the qnx.devpost.com form as is. Every number here is from the
quiet-machine run of 2026-12-01 (one guest, idle PC, QNX 8.0 x86_64 under QEMU 10.2.1 with
KVM inside WSL2, nested under Hyper-V; `scripts/qnx-rerun-all.sh`,
`docs/windows-runbook.md` section 7), from the files named beside them. The numbers in the
video and the gallery images (58,172 samples, 52.2%, 63.0% to 0.7%, 69.4%) come from the one
screen recording of 2026-12-11 (`video/footage/take.events.json`), which is a different run of the same benchmark.

Everything to upload is in this folder, `/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/submission`.

| File | Where it goes |
|---|---|
| `ntoflame-demo.mp4` | YouTube video (my voice, no burned captions, 2:54.2). Not in git, only on the MacBook Pro |
| `ntoflame-demo.srt` | YouTube captions |
| `youtube-thumbnail.png` | YouTube thumbnail (1280x720) |
| `devpost-thumbnail.png` | Devpost thumbnail (1500x1000) |
| `gallery-01.png` to `gallery-08.png` | Devpost image gallery, in that order |

## Before you submit

- [ ] The video is on YouTube as **Public**, with its captions and thumbnail (Part 1).
- [ ] Its URL is pasted under "Demo video URL" in Part 2 and into the Devpost form.
- [ ] The Devpost thumbnail and the 8 gallery images are uploaded.

# Part 1: YouTube

**Title** (100 characters max)

```
ntoflame: a sampling profiler that draws flame graphs for QNX 8.0
```

**Description**

```
ntoflame is a command-line sampling profiler I built for QNX 8.0. You point it at a running process from your PC, it copies a small agent to the target over ssh, samples every thread's call stack through /proc 499 times a second, and gives you a flame graph of where the time goes. Because QNX services are separate processes that talk by message passing, a blocked thread gets a label naming the server it was waiting on, like [REPLY: waiting on devb-eide] for the disk driver.

The video is one real screen recording of ntoflame on a QNX 8.0 guest, with the waits sped up and three short graphics between its stretches: SQLite's own benchmark recorded with one command (58,172 samples at 499 a second), the report showing that 52.2% of all samples were blocked on the disk driver, the same recording as a flame graph, a live model call that proposes a larger page cache, the change recorded again (getPageNormal falls from 63.0% to 0.7%), and a planted program with a known answer that ntoflame reports at 69.4% against the 70.0% its own clock measured.

Everything in this video was recorded on QNX 8.0 x86_64 running in a QEMU virtual machine with KVM, inside WSL2 on Windows 11, so I only show shares of samples and never timings. The accuracy runs use programs with a known answer (a function that takes exactly 70% of the time measured 70.0% on two CPUs and 70.6% on one), and every number is in the evidence folder of the repo.

Chapters:

0:00 The problem
0:13 One command
0:35 The report
0:53 The flame graph
1:13 Why QNX
1:33 Explain
1:51 One change
2:11 Before and after
2:24 A known answer
2:37 Measured on QNX 8.0

Source (Apache-2.0): https://github.com/ArvindVivek/ntoflame

Built for the QNX Global Hackathon.
```

**Tags**

```
ntoflame, QNX, QNX 8.0, QNX SDP, profiler, flame graph, sampling profiler, embedded, RTOS, procfs, QEMU, performance, developer tools, SQLite, hackathon
```

**Settings**

- Thumbnail: `youtube-thumbnail.png`
- Made for kids: No
- Category: Science & Technology
- Captions: Subtitles > Add language > English > Upload file > "With timing" > `ntoflame-demo.srt`
- Visibility: Public (Devpost rejects unlisted and private videos)

To rebuild the same film, run `npm --prefix video ci` and then `npm --prefix video run render`, and copy
`video/out/ntoflame-demo-draft-nosubs.mp4` and `video/out/ntoflame-demo-draft.srt` here under the names above.

# Part 2: Devpost

## 1. Project overview

**Project name** (60 characters max)

ntoflame: flame graphs for QNX 8.0

**Elevator pitch** (200 characters max)

A command-line profiler for QNX 8.0: point it at a running process and get a flame graph of where the time goes, with every thread blocked on a message labeled with the server it was waiting on.

**Thumbnail** (3:2)

`devpost-thumbnail.png` (1500x1000)

## 2. Project details

**About the project**

```markdown
## Inspiration
When a program is slow on Linux, most of us run perf and look at a flame graph without really thinking about it, and I wanted that same one-command habit on QNX. QNX already has good tools, but they answer different questions: the System Profiler records kernel events, `pidin` shows what each thread is doing at one instant, and the Momentics IDE has an Application Profiler whose own documentation says sampled call stacks may not be available. So I set out to build a small sampling profiler on QNX's own `/proc` interface that needs no rebuild and no IDE.

What made it interesting is the thing that is special about QNX. File access, networking and most other services are separate server processes that a program talks to by sending messages, and a thread that has sent a message sits in the REPLY state until the server answers. The kernel knows exactly which server that is, which means a profiler can say who a blocked thread is waiting for instead of just "blocked".

## What it does
You run `ntoflame record root@target -p <pid> -d 20` from your PC, and it copies a small agent to the QNX target over ssh, checks its SHA-256, runs it and brings the recording back. The agent samples every thread of the process 499 times a second through `/proc/<pid>` and walks frame pointers to get full call stacks. Time a thread spends blocked gets its own labeled leaf, such as `[REPLY: waiting on devb-eide]` (devb-eide is QNX's disk driver, which runs as an ordinary process), under the function that sent the message.

From one recording, `ntoflame svg` writes a standalone flame graph, `ntoflame view` opens it in speedscope, and `ntoflame report` and `ntoflame diff` give text summaries with 95% ranges, so a change is only reported when it is outside the noise. There is also an optional `ntoflame explain`, which sends the text report (never binaries or source) to Claude and prints suggestions, and it keeps a suggestion only if it names a function that is really in the profile with its real share.

Here is what it measured on the QNX 8.0 guest. Since that guest is a virtual machine, I only publish shares within one recording and sample counts, never timings.

- A test program that spends exactly 70% of its time in one function measured 70.0% (95% range 69.1 to 70.9) on two virtual CPUs and 70.6% (69.7 to 71.5) on one.
- A thread waiting on a reply from a server thread carried the label `[REPLY: waiting on nftarget]` in 9,963 of 9,971 samples (99.9%).
- A thread calling `fsync()` in a loop said `[REPLY: waiting on devb-eide]` in 9,930 of 9,965 samples (99.6%).
- On SQLite's own benchmark, `speedtest1`, the process was on the CPU in 39.1% of samples and blocked on a reply in 35.3%, and in 24.0% of all samples the reply it was waiting for was the disk driver's (the video is a separate run, where that share is 52.2%).

## How I built it
There are two halves. On the target, a C agent (about 1,100 lines of QNX-specific code in `target/qnx/` on top of a portable sampling core in `target/src/`) reads each thread's status, registers and one window of its stack per tick, using documented procfs `devctl()` commands and a `pread()` of `/proc/<pid>/as`, and writes raw addresses to a compact binary file. On the host, TypeScript on Node does everything else: an ELF symbol reader that finds QNX's libraries through the SDP sysroot, folded-stack and speedscope writers, the SVG flame graph, and the statistics behind the 95% ranges.

I wrote and tested the portable core first against a simulated target with known behavior (64 C tests and 239 host tests), so that `make test` runs on a Mac with no QNX SDK at all. Then, before trusting the agent on a real system, I wrote a probe program that checked every assumption about QNX's `/proc` on a QNX 8.0 guest, built with `mkqnximage` and booted under QEMU with KVM inside WSL2. Each of those probes and what it changed is written up in `evidence/probes/NOTES.md`.

## Challenges I ran into
The part that took longest was that a running thread on another CPU cannot simply be read. With no pause, about one register read in five was stale (agreement 0.797 with a live reference over 2,000 samples), and pausing the thread and reading at once was barely better (0.823), because the pause call returns before the thread has actually left its CPU. Pausing and then waiting until the thread's state says it has stopped gave 0.999, so the agent does that for every read. Blocked threads caused a related problem while recording SQLite, since a thread waiting on the disk driver would get its reply and run on between my register read and my stack read, and 842 of 4,985 stacks came out cut short until the agent paused every thread for the few microseconds of its read, which brought it to 0 of 4,983.

One CPU changed the rules again, because there the profiler itself is the running thread at every sample and `/proc` shows a thread the agent pushed off the CPU exactly like one that was only waiting (3,000 of 3,000 ticks identical). The agent now raises its priority on a one-CPU target and tells the two apart by CPU time, which put two busy threads at 50.0% against 49.2% by their own CPU clocks. I also found that a profiler can hang what it profiles: when a target exited mid-recording, the kernel held it at exit because the agent still had its `/proc` entry open, so the agent now sees that state and lets go.

## Accomplishments that I'm proud of
I'm proud that every claim is checked against a known answer on QNX itself rather than argued from the code, and that the whole evidence trail is in the repo, so a judge can open `evidence/accuracy/2cpu/summary.md` and see the 70% workload, the reply label and the `fsync()` label graded against the target's own truth file.

What pleased me almost as much was how `explain` turned out on a real workload. I made one live call on SQLite's whole-run profile, and its first suggestion was a larger page cache. Applied as `--cachesize 100000`, the stacks reading pages (`getPageNormal`) went from 63.3% to 0.3% of samples in the first pair (the video's own run shows 63.0% to 0.7%), and the whole run needed 59.7% to 62.1% fewer samples in 11 of 13 repeated pairs. The other two pairs only improved 35% and 39% because the guest stalled on its virtual disk, which is written up in `evidence/defects/` rather than hidden.

## What I learned
Measure first, because three of my design decisions were wrong until the guest corrected them: which threads need pausing, how the agent writes its output (a write per sample stalled behind the very filesystem server I was profiling, and 72% of ticks were skipped until I buffered in memory), and what priority the agent should run at. I also learned how much QNX's message passing gives a profiler for free, since the kernel already knows who every blocked thread is waiting for.

The two QNX unwinding libraries taught me something too. libunwind-nto and libbacktrace returned no stacks at first, and it turned out the problem was my probe, because QNX allows only one write open of a process's `/proc/<pid>/as` and my probe was holding it. Read-only, both walked 300 of 300 stacks. I kept my own frame-pointer walker because the agent needs that one open to pause threads, which means code has to be built with `-fno-omit-frame-pointer` (without it, 0 of 300 stacks reach the entry function), and the docs say so plainly.

## What's next for ntoflame
The first thing I'd add is unwinding for code built without frame pointers. Both QNX libraries already work on QNX 8.0, so the plan is to let the agent give up its write open of `/proc/<pid>/as` for targets where pausing isn't needed and hand the stack to libunwind-nto. That matters because a lot of production code ships without frame pointers, and right now those stacks stop at the function that was running.

Beyond that, I want to run it on real hardware and on aarch64, starting with a Raspberry Pi 4 running QNX 8.0, and rerun every measurement in `evidence/` there, since a virtual machine is exactly where I had to be careful about what the numbers mean. I'd also like a VS Code command that records and opens the flame graph in one step, because today that is a task in `.vscode/tasks.json`, and the whole point of ntoflame is that looking at a profile should take one command.
```

**Built with** (comma-separated, 25 max)

c, typescript, node.js, qnx, qnx-os-8.0, qnx-sdp-8.0, qcc, procfs, devctl, mkqnximage, qemu, kvm, wsl2, ssh, elf, speedscope, svg, sqlite, claude-api, remotion, make

**"Try it out" links**

- Source: https://github.com/ArvindVivek/ntoflame (public, Apache-2.0)

**Image gallery** (upload in this order, all 1920x1280)

1. `gallery-01.png`: One command records the whole run on QNX 8.0: 58,172 samples of SQLite's own benchmark, 499 a second.
2. `gallery-02.png`: The report: 52.2% of all samples were blocked in MsgSend, waiting on devb-eide, the disk driver.
3. `gallery-03.png`: The same recording as a flame graph, with blocked time in blue-gray and the waits on the disk driver labeled [REPLY: waiting on devb-eide].
4. `gallery-04.png`: Registers read while a thread runs were right 79.7% of the time; the agent pauses each thread until it stops, and they are right 99.9% of the time.
5. `gallery-05.png`: A live model call reads only the text report; each suggestion's share is checked against the report.
6. `gallery-06.png`: After one change, a larger SQLite page cache, getPageNormal falls from 63.0% of the samples to 0.7%.
7. `gallery-07.png`: A planted program with a known answer: its own clock says it spent 70.0% of its time in one function (share_a 0.6999), and ntoflame reports 69.4% for the same run.
8. `gallery-08.png`: The numbers, all measured on QNX 8.0 in a QEMU/KVM virtual machine, not device hardware.

**Demo video URL**

[paste the YouTube URL after upload; it must be Public]

## 3. Additional info (seen by judges only)

**Submitter Type:** Individual

**Submitter Country of Residence:** United States

**Organization name:** (leave blank)

**Is your project new, or did it exist before November 2, 2026?** New. The first commit is 2026-11-28 ("Add Apache-2.0 license, gitignore and Node/TypeScript config"), and all of the code was written during the hackathon.

**If it existed before November 2, 2026, explain:** N/A

**Category:** Developer Tooling & Host Tools

**Public repo URL:** https://github.com/ArvindVivek/ntoflame

**Build and run instructions (QNX version, target, toolchain)**

```
QNX version: QNX SDP 8.0 (QNX OS 8.0.0)
Target:      QNX 8.0 x86_64 guest under QEMU 10.2.1 with KVM, inside WSL2 on Windows 11;
             no hardware. Image from mkqnximage (--secure-procfs=no, 1 or 2 CPUs, 1 GB RAM).
Toolchain:   qcc -Vgcc_ntox86_64 (gcc 12.2) from the Linux-host SDP 8.0, in WSL2;
             Node 22.18 or newer and npm on the host.

npm install
make test                      # host gate on macOS or Linux, no QNX SDK needed
make demo                      # simulated recordings in build/demo/
. ~/qnx800/qnxsdp-env.sh       # then, with QNX SDP 8.0:
scripts/fetch-sources.sh       # SQLite sources for the demo workload
make qnx                       # build/qnx/ntoflame-agent, nftarget, nfprobe
make qnx-sqlite                # build/qnx/speedtest1

# From the host, with the guest's ssh forwarded to port 2301:
host/bin/ntoflame.ts record root@127.0.0.1 --port 2301 -p <pid> -d 10 -o run.nfl
host/bin/ntoflame.ts report run.nfl --bin build/qnx
host/bin/ntoflame.ts svg    run.nfl --bin build/qnx
scripts/qnx-accuracy.sh evidence/accuracy/2cpu 20
scripts/qnx-demo.sh
```

Nothing is installed on the target: `record` copies the agent over ssh, checks its SHA-256, runs it and removes it. The same steps are in the README section "Build and test" at https://github.com/ArvindVivek/ntoflame#build-and-test while `docs/windows-runbook.md` walks through making and booting the guest step by step.

**Explain how your project meets the main technology requirement**

ntoflame runs on QNX OS 8.0 and is built with QNX SDP 8.0. The agent in `target/qnx/` and `target/src/` is cross-compiled with `qcc -Vgcc_ntox86_64` (`make qnx` in `Makefile`) and runs on a QNX 8.0.0 x86_64 guest, where every result in `evidence/` was recorded. It uses these QNX interfaces, all of them documented:

- **procfs (`/proc/<pid>`)**, QNX's filesystem view of each process. The agent opens `/proc/<pid>/ctl` and `/proc/<pid>/as` in `nfl_procfs_open()` in `target/qnx/procfs.c`.
- **`devctl(DCMD_PROC_TIDSTATUS)`** reads each thread's state and, for a thread in the SEND or REPLY state, `blocked.connect.pid`, the server it is waiting on (`pf_thread_next()` in `target/qnx/procfs.c`). That pid is turned into a name through `/proc/<pid>/exefile` in `pf_server_name()`, which is where the `[REPLY: waiting on devb-eide]` labels come from.
- **`devctl(DCMD_PROC_THREADCTL)`** with `_NTO_TCTL_ONE_THREAD_HOLD` and `_NTO_TCTL_ONE_THREAD_CONT` pauses one thread for the few microseconds of its read and then waits until it has left its CPU (`pf_hold()` and `pf_release()`). The probe evidence for why the wait is needed is `evidence/probes/p5-nohold-2cpu.log` and `evidence/probes/p5-hold-2cpu.log`.
- **`devctl(DCMD_PROC_CURTHREAD)` and `devctl(DCMD_PROC_GETGREG)`** read the instruction, stack and frame pointers (`pf_get_regs()`), and a **`pread()` of `/proc/<pid>/as`** reads the stack window (`pf_read_mem()`), which the frame-pointer walker `nfl_fpwalk()` in `target/src/fpwalk.c` follows.
- **`devctl(DCMD_PROC_MAPINFO)` and `devctl(DCMD_PROC_MAPDEBUG)`** list the loaded objects and their paths (`pf_maps()`), so the host can symbolize against the ELF files in the SDP sysroot (`host/src/elf.ts`, `host/src/symbolize.ts`).
- **QNX message passing (`MsgSend` and the REPLY state)** is what the wait labels show, and **`mkqnximage`** from the SDP built the guest image (`evidence/probes/mkqnximage-options.txt`).

The host side (`host/src/remote.ts`, function `record()`) pushes the agent over ssh and verifies it with `verifyAgent()`, and `host/src/svg.ts` (`toSvg()`) draws the flame graph. Evidence files: `evidence/accuracy/2cpu/summary.md`, `evidence/accuracy/1cpu/summary.md`, `evidence/demo/st1-wall.report.txt`, `evidence/demo/st1-wall.folded.txt` and `evidence/probes/NOTES.md`. The demo video is one continuous screen recording of ntoflame against the QNX 8.0 guest, with waits sped up and three diagrams between its stretches (paragraphs in `docs/voiceover-script.md`; the times are scene starts in the final video): the one-command recording of SQLite on QNX is paragraph 2 (0:13), the devb-eide labels in the report and the flame graph are paragraphs 3 and 4 (0:35 and 0:53), the REPLY wait and the register-read probe on QNX are paragraph 5 (1:13), the live model call and the measured change are paragraphs 6 and 7 (1:33 and 1:51), and the known-answer accuracy run is paragraph 9 (2:24).

**Upstream project URL:** N/A

**Pull request URL:** N/A

**Codelab link:** N/A

**How likely are you to use QNX again?** Very likely

**How much did this hackathon help you develop new skills?** A lot

**AI tools question** (the form asks which AI tools you used)

I used Claude Code for planning, writing the code and tests, the docs and the demo video, while every number it produced had to come out of a run on the QNX guest and land in `evidence/` before it went anywhere. ntoflame itself also has one optional AI feature: `ntoflame explain` sends the text report (never binaries or source) to the Claude API and prints suggestions, but it only calls the API when you set an API key and pass `--live`, and by default it plays back recorded replies with no network call. Each suggestion has to name a function that is really in the profile with its real share, or ntoflame leaves it out and says why. I made 21 live calls during development (two `explain` calls whose replies are in `evidence/explain/`, and 19 in the tune loop's reduced comparison in `evidence/tune/ablation/`), and every reply is saved so it can be replayed without a key.

**Eligibility**

- [x] I am of the age of majority in my jurisdiction.
- [x] I am a resident of an eligible jurisdiction.
- [x] I am not an employee or agent of BlackBerry/QNX, Devpost, or their affiliates.

## 4. Submit

- [x] I have read and agree to the Official Rules and Devpost Terms.
