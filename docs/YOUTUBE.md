# YouTube upload sheet: ntoflame

**Title** (under 100 characters)

ntoflame: a sampling profiler that draws flame graphs for QNX 8.0

**Description**

ntoflame is a command-line sampling profiler I built for QNX 8.0. You point it at a running process from your PC, it copies a small agent to the target over ssh, samples every thread's call stack through /proc 499 times a second, and gives you a flame graph of where the time goes. Because QNX services are separate processes that talk by message passing, a blocked thread gets a label naming the server it was waiting on, like [REPLY: waiting on devb-eide] for the disk driver.

The video is one real screen recording of ntoflame on a QNX 8.0 guest, with the waits sped up and three short graphics between its stretches: SQLite's own benchmark recorded with one command (58,172 samples at 499 a second), the report showing that 52.2% of all samples were blocked on the disk driver, the same recording as a flame graph, a live model call that proposes a larger page cache, the change recorded again (getPageNormal falls from 63.0% to 0.7%), and a planted program with a known answer that ntoflame reports at 69.4% against the 70.0% its own clock measured.

Everything in this video was recorded on QNX 8.0 x86_64 running in a QEMU virtual machine with KVM, inside WSL2 on Windows 11, so I only show shares of samples and never timings. The accuracy runs use programs with a known answer (a function that takes exactly 70% of the time measured 70.0% on two CPUs and 70.6% on one), and every number is in the evidence folder of the repo.

Chapters (approximate; check them against the finished video before uploading, because the recorded voice sets the real times):

0:00 The problem
0:14 One command
0:35 The report
0:51 The flame graph
1:11 Why QNX
1:30 Explain
1:48 One change
2:07 Before and after
2:23 A known answer
2:38 Measured on QNX 8.0

Source (Apache-2.0): https://github.com/ArvindVivek/ntoflame

Built for the QNX Global Hackathon.

**Tags**

ntoflame, QNX, QNX 8.0, QNX SDP, profiler, flame graph, sampling profiler, embedded, RTOS, procfs, QEMU, performance, developer tools, SQLite, hackathon

**Visibility:** Public (Devpost rejects unlisted and private videos)

**Category:** Science & Technology

**Made for kids:** No

**Thumbnail:** `media/thumbnail.png` (1280x720, 16:9)

**Subtitles:** upload `video/out/ntoflame-demo-draft.srt` (English) with the video.

## Owner steps

All paths are inside the repo, `/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame`.
The full reference is `video/README.md`, "Record and rebuild on the Mac".

### 1. Record the voice

Read `docs/voiceover-script.md`, the section "The script", from scene 1 to scene 10 in one take
(411 words). Pause about 2 seconds between paragraphs, since the build finds the scenes by those
gaps, and keep pauses inside a paragraph under a second. Leave about a second of silence at the start
and the end. If a sentence goes wrong, pause 2 seconds and read the whole paragraph again, then cut
the bad take out before building.

The film has no slack: with a placeholder voice the script read in 3:13.4, the build sped that up by
10 percent (its maximum) and the film then ran 2:57.0, about a second under the 2:58 limit. A real voice
that is slower than that makes `npm run voice` fail with the number of seconds it is over.

Save it as `video/voiceover.mp3` (mp3, wav or m4a all work). Voice Memos files cannot be read in
place, so drag the recording to Downloads first and then copy it in:

```
cp ~/Downloads/<your recording>.m4a "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video/voiceover.mp3"
```

If the recording is not already an mp3, convert it instead (replace `Recording.m4a` with the real file name):

```
ffmpeg -i ~/Downloads/Recording.m4a -codec:a libmp3lame -q:a 2 "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video/voiceover.mp3"
```

### 2. Build the video

```
npm --prefix "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video" install
npm --prefix "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video" run voice
npm --prefix "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video" run render
```

`npm run voice` (`scripts/voice.mjs`) splits the paragraphs, levels them and times the scenes, the take and
the subtitles to the voice; `npm run render` then renders. The voice step stops with a message if the paragraph
count does not match the script. In that case run `npm --prefix video run voice -- --min-silence 1.4` until it
passes, then add `"voice": { "minSilence": 1.4 }` to `video/kit.config.json`, because render runs the voice step
again without the flag, and run render again. More detail is in `video/README.md`, section 4 "Fix a mis-split".

If `npm run voice` instead fails on length (over 2:58), cut words from the script, not pauses: the voice
step already took the full 10 percent speed-up, and the pauses between paragraphs are about 0.9 s in the film
whatever you leave in the recording. Change the same words in `docs/voiceover-script.md` and in `narration` in
`video/src/data.ts` (the step checks that they match), and note that `video/README.md` section 5 says to run
`npm run voice` again after any word change.

When it passes, the film's real scene times are printed in its table and written to `video/src/voice-timing.json`;
update the chapters above to those start times (each chapter needs to be at least 10 seconds long, and the first
must be 0:00).

Outputs:

- `video/out/ntoflame-demo-draft-nosubs.mp4`: **upload this one**.
- `video/out/ntoflame-demo-draft.srt`: the subtitles to upload with it.
- `video/out/ntoflame-demo-draft.mp4`: the same video with subtitles burned in (a backup).

Then commit `video/voiceover.mp3` and `video/src/voice-timing.json` so the video rebuilds the same
way on any machine.

### 3. Check the length (must be under 3:00)

```
ffprobe -v error -show_entries format=duration -of csv=p=0 "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video/out/ntoflame-demo-draft-nosubs.mp4"
```

It must print less than `180`. The voice step already fails above 2:58 and speeds the voice up by at
most 10 percent if it is only a little long.

Then play the video at each chapter time above and fix any that land more than a few seconds off.

### 4. Upload

Upload `video/out/ntoflame-demo-draft-nosubs.mp4` to YouTube with the title, description, tags and
thumbnail above, add the `.srt` under Subtitles, set it to **Public**, and paste the URL into
`docs/SUBMISSION.md` ("Demo video URL") and the Devpost form.
