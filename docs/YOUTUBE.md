# YouTube upload sheet: ntoflame

**Title** (under 100 characters)

ntoflame: a sampling profiler that draws flame graphs for QNX 8.0

**Description**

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

**Tags**

ntoflame, QNX, QNX 8.0, QNX SDP, profiler, flame graph, sampling profiler, embedded, RTOS, procfs, QEMU, performance, developer tools, SQLite, hackathon

**Visibility:** Public (Devpost rejects unlisted and private videos)

**Category:** Science & Technology

**Made for kids:** No

**Thumbnail:** `media/thumbnail.png` (1280x720, 16:9)

**Subtitles:** upload `video/out/ntoflame-demo-draft.srt` (English) with the video.

## Upload steps

All paths are inside the repo, `/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame`.

The film is built with my recorded voice and runs 2:54.2. The file to upload is `video/out/ntoflame-demo-draft-nosubs.mp4`, and the captions are in `video/out/ntoflame-demo-draft.srt`.

1. Upload `video/out/ntoflame-demo-draft-nosubs.mp4` to YouTube.
2. Paste the title, description and tags from above, and set the thumbnail to `media/thumbnail.png`.
3. Set Category to Science & Technology and Made for kids to No.
4. Under Subtitles choose Add language > English > Upload file > "With timing", and pick `video/out/ntoflame-demo-draft.srt`.
5. Set Visibility to Public.
6. Paste the video URL under "Demo video URL" in `docs/SUBMISSION.md` and into the Devpost form.

To rebuild the same film, run `npm --prefix video ci` and then `npm --prefix video run render`. It uses the committed `video/voiceover.mp3` and `video/voice-splits.json`.
