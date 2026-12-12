# YouTube upload sheet: ntoflame

**Title** (under 100 characters)

ntoflame: a sampling profiler that draws flame graphs for QNX 8.0

**Description**

ntoflame is a command-line sampling profiler I built for QNX 8.0. You point it at a running process from your PC, it copies a small agent to the target over ssh, samples every thread's call stack through /proc 499 times a second, and gives you a flame graph of where the time goes. Because QNX services are separate processes that talk by message passing, a blocked thread gets a label naming the server it was waiting on, like [REPLY: waiting on devb-eide] for the disk driver.

The video is one continuous screen recording, with the waits sped up: SQLite's own benchmark recorded with one command, the disk-driver wait found in the report and the flame graph, a live model call that proposes a larger page cache, the change recorded again, and a program with a known answer measured to within a point.

Everything in this video was recorded on QNX 8.0 x86_64 running in a QEMU virtual machine with KVM, inside WSL2 on Windows 11, so I only show shares of samples and never timings. The accuracy runs use programs with a known answer (a function that takes exactly 70% of the time measured 70.0% on two CPUs and 70.6% on one), and every number is in the evidence folder of the repo.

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
(411 words, about 2:56 at an even pace). Pause about 2 seconds between paragraphs, since the
build finds the scenes by those gaps, and keep pauses inside a paragraph under a second. Leave about a
second of silence at the start and the end. If a sentence goes wrong, pause 2 seconds and read
the whole paragraph again, then cut the bad take out before building.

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
cd "/Users/arvind/Documents/Hackathons/QNX Global Hackathon 2026/ntoflame/video"
npm ci
npm run render
```

`npm run render` runs the voice step (`scripts/voice.mjs`: splits the paragraphs, levels them, times
the scenes and subtitles to the voice) and then renders. It stops with a message if the paragraph
count does not match the script. In that case run `npm --prefix video run voice -- --min-silence 1.4` until it
passes, then add `"voice": { "minSilence": 1.4 }` to `video/kit.config.json`, because render runs the voice step
again without the flag, and render again. More detail is in `video/README.md`, section 4 "Fix a mis-split".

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

### 4. Upload

Upload `video/out/ntoflame-demo-draft-nosubs.mp4` to YouTube with the title, description, tags and
thumbnail above, add the `.srt` under Subtitles, set it to **Public**, and paste the URL into
`docs/SUBMISSION.md` ("Demo video URL") and the Devpost form.
