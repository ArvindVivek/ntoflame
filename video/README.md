# Demo video

The demo video is a program: [Remotion](https://www.remotion.dev) (React) draws every frame
from the real inputs in this repo, and one command renders the MP4. Nothing is edited by hand.
The film runs 2:54.2 with my recorded voice (limit 2:58). The build sped the voice up by 6.2% (pitch kept) to fit.

- `footage/take.mp4`: one continuous screen recording of ntoflame against the QNX 8.0 guest, with
  `footage/take.events.json` (when each step happened, and where on screen) and `footage/EDL.json` (which
  stretch of it each scene plays). How it is recorded: `take/README.md`.
- `../media/*.svg`: the real flame graphs. Their frames and colors are read from the files.
- `src/data.ts`: the timeline, the narration and every number on screen, each with its source.
- `../docs/voiceover-script.md`: the narration; the words in `src/data.ts` must match it, and with a recording the scene times come from the voice.

## Render it (macOS, Linux or Windows)

Prerequisites: Node 20 or newer and npm. Nothing else: Remotion downloads its own headless
browser on the first render and ships its own ffmpeg. The fonts come from npm.

```
cd video
npm ci
npm run render        # writes out/ntoflame-demo-draft.mp4 (1920x1080, 30 fps, H.264)
npm run thumbnail     # writes ../submission/youtube-thumbnail.png (1280x720)
npm run frames        # optional: review frames every 5 s into out/frames/
npm run audit         # optional: layout audit of every frame (text size, margins, spills, overlaps); prints "audit: clean"
npm run studio        # optional: preview and scrub in the browser
```

## Record and rebuild on the Mac

Everything the build needs is committed, the screen recording (`footage/`) included. On the Mac: clone the
repo and run `npm run render` (the recorded voice, `voiceover.mp3`, is committed). The take does not need to be recorded again;
to re-record it anyway (it needs the Linux host with the QNX guest), follow `take/README.md`.

### 1. Prerequisites

- Node 20 or newer and npm. Nothing else: the audio steps use the ffmpeg that ships inside Remotion
  (`node_modules/@remotion/compositor-*`), so there is no Homebrew step and no Xcode command-line tools.
- `cd video && npm ci`. The first render also downloads Remotion's headless browser (about 100 MB).

### 2. Record one file

Read `../docs/voiceover-script.md` (the section "The script") from the first paragraph to the last, in one
take. One paragraph is one scene.

- Pause about 2 seconds between paragraphs (count "one-thousand-one, one-thousand-two"). Keep the pauses
  inside a paragraph under a second; the step treats the longest gaps as the paragraph breaks.
- Leave about a second of silence at the start and at the end. Both are trimmed.
- If a sentence goes wrong, do not restart the file: pause 2 seconds and read the whole paragraph again, then
  cut the bad take out of the recording (or list the spans, see "Fix a mis-split"). A retake left in the file is
  one paragraph too many and the step stops with a message saying so.
- Quiet room, mouth about a hand-width from the microphone, normal speaking level, no clipping. The level does
  not need to be exact: every paragraph is normalized to one loudness (about -18 LUFS) and the finished
  soundtrack to -16 LUFS.
- Mono or stereo; mp3, wav or m4a (anything ffmpeg reads). Save it as `video/voiceover.mp3`, or pass another
  file with `npm run voice -- --input path/to/file.m4a`. On macOS the Voice Memos folder cannot be read by other
  programs ("Operation not permitted"): drag the recording to Downloads first.
- Commit `voiceover.mp3`. It is a few MB, and it is the source of truth: with it the repo rebuilds the same
  video on any machine.

### 3. Build

```
cd video
npm run render
```

`npm run render` runs the voice step (`scripts/voice.mjs`) and then renders. To run only the voice step and look
at what it found, without rendering: `npm run voice`. To review the whole cut before recording, with a
placeholder voice (macOS `say`, or the Windows synthesizer): `npm run render -- --say`; do not commit the
`src/voice-timing.json` that run writes (run `npm run voice` with no placeholder to restore it).

The voice step:

1. reads the scenes and their words from `src/data.ts` and checks them against the paragraphs of
   `../docs/voiceover-script.md`; it stops, naming the first differing word, if they disagree;
2. finds the paragraph gaps with ffmpeg's silence detector (-38 dB). The N-1 longest gaps (N = the number of
   spoken scenes) are the paragraph breaks, provided they clearly stand out from every other pause;
3. cuts the N takes, trims the silence at both ends of each (-42 dB) and levels them;
4. finds where each sentence, clause and word starts, from the pauses inside the take;
5. sets every scene to its real length (lead + voice + tail; the silent end card keeps its own length) with a
   tidy gap of about 0.9 s between paragraphs, so the video has no dead air; every picture cue follows the
   words it is tied to;
6. writes the outputs below, prints a table (script time, new start, voice length, scene length) and the film
   length. It fails if the film would run over 2:58, saying by how much; if it is only a little long, it first
   speeds the voice up by at most 10 percent (pitch kept) and says so.

| Output | Where | Committed |
|---|---|---|
| `src/voice-timing.json`: scene times, word times, subtitle cues | `src/` | yes, so a render is reproducible |
| `out/voice-clean.wav`: the soundtrack | `out/` | no, rebuilt from the mp3 on every run |
| `out/ntoflame-demo-draft.srt`: subtitles for YouTube | `out/` | no, rebuilt |

The renders are `out/ntoflame-demo-draft-nosubs.mp4` (upload this one to YouTube together with the `.srt`) and
`out/ntoflame-demo-draft.mp4` (subtitles burned in; skip it with `--no-burned`). Subtitle cues are at most two
lines of 42 characters, split between words only. Timing is by pauses, not by speech recognition, so it is
accurate to a fraction of a second, not to the frame.

### 4. Fix a mis-split

If the number of paragraphs found is not the number in the script, the step stops and prints every gap of 0.6 s
or more with its time, and a suggested command. Then either run `npm --prefix video run voice -- --min-silence 1.4`
until it passes (every gap at least that long splits), and then add `"voice": { "minSilence": 1.4 }` to
`video/kit.config.json`, because render runs the voice step again without the flag, and render again; or give the cut times yourself in
`video/voice-splits.json`, which is committed and used automatically:

```
{ "splits": [29.8, 63.6, 90.4, 144.2, 173.9] }
```

That is N-1 times in seconds into the recording, one inside each paragraph gap (read them in any audio player).
To leave a retake out, give `"spans": [[from, to], ...]` instead, one `[from, to]` per paragraph.

Other options: `--limit <seconds>` (default 178) and `--script-check off` (skip the comparison with the
script). They can also be set in `kit.config.json` under `"voice"`: `minSilence`, `limit`, `scriptCheck`,
`splits` and `script`.

### 5. Re-time or adjust

Do not edit scene times in `src/data.ts` while a recording exists; the voice step writes them. To move one
picture change, nudge its cue in the scene file: `cue(s, 'this flame graph', -0.3)` (seconds). To change a
scene's length, record it again. If the words in `src/data.ts` change, run `npm run voice` again; the render
stops with "voice-timing.json is stale" otherwise. To go back to estimated times, delete `voiceover.mp3` and run
`npm run voice`.

### 6. What was tested where

The final film was built on macOS on 2026-12-14 with my recorded voice, with caption timing from speech
recognition (whisper-cpp large-v3-turbo). It runs 2:54.2 (limit 2:58) after the voice was sped up 6.2 %; 124.4 s of it
(71.4 %) is the real take; 44 caption cues were written; the voice measures -16.0 LUFS integrated at a true peak of
-1.8 dB; the 18 video tests pass; and typecheck and `npm run audit` are clean. The Windows synthetic-voice pipeline
(`scripts/dev/`, the Tests subsection below) is still how the splitter's accuracy was measured.

### Tests

`scripts/dev/` (Windows only) builds a test recording from the narration in `src/data.ts` with System.Speech,
placing every word itself, so the exact word times are known:

```
node scripts/dev/make-test-voice.mjs                 # out/test-voice/test.mp3 and truth.json
node scripts/voice.mjs --input out/test-voice/test.mp3 --script-check off
node scripts/dev/check-voice.mjs                     # split accuracy, word and subtitle error, silences
node scripts/dev/show-cues.mjs                       # every cue(...) in frames, flags out-of-order ones
```

## Re-time a scene

With a recording, scene and phrase times are measured from the voice (see above). Without one, open
`src/data.ts` and change that scene's `start` and `end` (seconds), then shift the scenes after it. Inside a
scene, every picture change is tied to a phrase of the narration (`cue(scene, 'One more command')`), so it moves
with the words. If you change the words, change them in `narration` too; a cue whose phrase is no longer in the
narration stops the render with a message naming it.

## Change a number

Every number on screen is in `src/data.ts` under `numbers`, with the evidence file it came from.
They are development numbers from the run of 2026-11-30. After a new run, edit them there.
The take shows its own live values. A callout that quotes the take reads the value from
`footage/take.events.json` (logged from the screen while recording), never from `numbers`.

## Stills for the README and Devpost

`media/screenshots/` holds eight frames of this cut, rendered with captions off (as the voiced film plays):
975, 1370, 1820, 2691, 2950, 3740, 4670 and 5100 (record, report, search, register reads, live model call,
one change, known answer, the close). `submission/gallery-01.png` to `-08.png` are the same frames centred
on a 1920x1280 canvas in the film's background color (`#110f0d`). After a re-cut, render the frames again with
`npx remotion still Demo --frame=N --props='{"captions":"off"}'` and keep the order.

## Brand art

`assets/brand/` holds official art supplied by the owner. `qnx-logo.png` is the QNX logo
(QNX's GitHub organization avatar, 460 px, transparent background). The kit shows it whole, in
its own colors, never larger than its native size, through `QnxLogo` in `src/kit/UI.tsx`; the
file name is set in `src/kit/theme.ts` (`brand.qnxLogo`). To replace it or add hackathon art,
drop the file in `assets/brand/` and point `brand` at it. If the logo file is missing, "QNX" is
drawn as text instead. No other logos are used; other projects are named in plain text.

## Caption timing

`voiceover.mp3` is a straight conversion of my original recording, `voiceover-original.m4a`, which is kept beside it.

`npm run voice` times every caption word. When `whisper-cli` (whisper.cpp, `brew install whisper-cpp`) and its
model `~/.cache/whisper-models/ggml-large-v3-turbo.bin` are installed, it transcribes each paragraph's take on this
machine, matches the heard words to the script, and starts each clause at the pause the speaker actually made; the
log says "word times from speech recognition (N of M script words heard)". `--asr off` or a missing tool falls back to
the pauses alone ("word times from the pauses only"), which can put a caption up to about 2 s off. The captions'
words always come from the script, never from the transcript. The committed `src/voice-timing.json` was made with
speech recognition on a Mac; a rerun without it (for example on Windows) changes the caption times, so do not commit
that run.

## Layout of the project

```
kit.config.json     which flame graphs to load, and the output names
footage/            the take, its events and the EDL (see take/README.md)
take/               the scripts that record the take on the Linux host
scripts/prep.mjs    SVG -> frames, assets and footage -> public/
scripts/take.mjs    fits each scene's EDL stretches to its length; stops on a misfit
scripts/voice.mjs   the voice step: split, cut, level, time the words, subtitles
scripts/render.mjs  voice step, prep, then render
scripts/dev/        Windows-only test harness for the voice step
scripts/frames.mjs  review frames from the MP4
src/kit/            reusable: nothing in here knows about ntoflame
  theme.ts          colors, type scale, layout bands, easing, brand file names
  timing.ts         scene specs, cue(scene, phrase), caption chunks
  demo.tsx          plays the take: camera on mark boxes, callouts, speed badge, timer, pointer, inset diagram
  edl.ts            fitting a scene's stretches of take to its length (tests in edl.test.ts)
  FlameGraph.tsx    a real flame graph: build-up by depth, zoom, focus, callouts
  Charts.tsx        Counter, StatCard, BarChart, StackedBar, RangeChart, SourceLine
  ArchDiagram.tsx   boxes, arrows that draw themselves, moving packets
  UI.tsx            Header, TargetBadge, QnxLogo, SceneTitle, LowerThird, Chip, Rise, Captions
src/voice-timing.json  written by the voice step; committed
src/data.ts         entry-specific: scenes, narration, numbers, sources
src/scenes/         entry-specific: Take.tsx (the take paragraphs), Graphics.tsx (the graphic scenes)
src/Video.tsx       scenes in order, header, captions or voiceover
```

`src/generated/` and `public/` are written by `prep` and are not committed.

## Reuse the kit for another entry

Copy `video/` (without `clips/`, `footage/`, `out/` and `node_modules/`) into the other repo, then:

1. `kit.config.json`: list that entry's flame graph SVGs, if it has them, and set the output file name.
   Record that entry's take with its own `take/demo.sh` (see `take/README.md`) and write its `footage/EDL.json`.
2. `src/data.ts`: keep the `baseScenes` array and the `withVoice` line below it; the product block, the scenes with their times and narration from that
   entry's voiceover script, and its numbers with sources.
3. `src/scenes/`: one component per scene, built from the kit. Map scene ids to components
   in `src/Video.tsx` (`pictures`).
4. `package.json` needs no change. `src/kit/` should need none either.

Rules the kit assumes: nothing smaller than 28 px, one accent color, a source line under every
number, and the target badge in the header for the whole video.
