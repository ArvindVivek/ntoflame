# Demo video

The demo video is a program: [Remotion](https://www.remotion.dev) (React) draws every frame
from the real inputs in this repo, and one command renders the MP4. Nothing is edited by hand.

- `clips/*.cast`: terminal recordings made against the QNX 8.0 guest. They are replayed as text.
- `../media/*.svg`: the real flame graphs. Their frames and colors are read from the files.
- `src/data.ts`: the timeline, the narration and every number on screen, each with its source.
- `../docs/voiceover-script.md`: the narration; the scene times in `src/data.ts` come from it.

## Render it (macOS, Linux or Windows)

Prerequisites: Node 20 or newer and npm. Nothing else: Remotion downloads its own headless
browser on the first render and ships its own ffmpeg. The fonts come from npm.

```
cd video
npm ci
npm run render        # writes out/ntoflame-demo-draft.mp4 (1920x1080, 30 fps, H.264)
npm run thumbnail     # writes ../media/thumbnail.png (1280x720)
npm run frames        # optional: review frames every 5 s into out/frames/
npm run studio        # optional: preview and scrub in the browser
```

## Add the voiceover

Save the recorded narration as `video/voiceover.mp3` and run `npm run render` again.

- With the file present, it is the soundtrack and the captions are left out.
- Without it, the video is silent and the narration is burned in as captions.
- Scene lengths are the same either way; they come from `src/data.ts`, not from the audio.
  Record to the scene times in `docs/voiceover-script.md`.
- To force captions on or off: `npm run render -- --props='{"captions":"on"}'` (or `"off"`).

## Re-time a scene

Open `src/data.ts` and change that scene's `start` and `end` (seconds), then shift the scenes
after it so they still follow one another. That is all: inside a scene, every picture change is
tied to a phrase of the narration (`cue(scene, 'One more command')`), so it moves with the
words. If you change the words, change them in `narration` too; a cue whose phrase is no longer
in the narration stops the render with a message naming it.

Phrase times are estimated from the words (longer words and punctuation take longer). If a cue
lands early or late against the real recording, nudge it with the third argument, in seconds:
`cue(s, 'this flame graph', -0.3)`.

## Change a number

Every number on screen is in `src/data.ts` under `numbers`, with the evidence file it came from.
They are development numbers from the run of 2026-11-30. After a new run, edit them there.
The terminal clips show their own live values; they are labeled as live re-runs where they
differ from the graded run.

## Brand art

`assets/brand/` holds official art supplied by the owner. `qnx-logo.png` is the QNX logo
(QNX's GitHub organization avatar, 460 px, transparent background). The kit shows it whole, in
its own colors, never larger than its native size, through `QnxLogo` in `src/kit/UI.tsx`; the
file name is set in `src/kit/theme.ts` (`brand.qnxLogo`). To replace it or add hackathon art,
drop the file in `assets/brand/` and point `brand` at it. If the logo file is missing, "QNX" is
drawn as text instead. No other logos are used; other projects are named in plain text.

## Layout of the project

```
kit.config.json     which clips and flame graphs to load, and the output names
scripts/prep.mjs    casts -> screen snapshots (via a terminal emulator), SVG -> frames, assets -> public/
scripts/render.mjs  prep, then render
scripts/frames.mjs  review frames from the MP4
src/kit/            reusable: nothing in here knows about ntoflame
  theme.ts          colors, type scale, layout bands, easing, brand file names
  timing.ts         scene specs, cue(scene, phrase), caption chunks
  Terminal.tsx      plays a .cast: pacing map, camera, typed commands, highlight boxes
  FlameGraph.tsx    a real flame graph: build-up by depth, zoom, focus, callouts
  Charts.tsx        Counter, StatCard, BarChart, StackedBar, RangeChart, SourceLine
  ArchDiagram.tsx   boxes, arrows that draw themselves, moving packets
  UI.tsx            Header, TargetBadge, QnxLogo, SceneTitle, LowerThird, Chip, Rise, Captions
src/data.ts         entry-specific: scenes, narration, numbers, sources
src/scenes/         entry-specific: one file per scene
src/Video.tsx       scenes in order, header, captions or voiceover
```

`src/generated/` and `public/` are written by `prep` and are not committed.

## Reuse the kit for another entry

Copy `video/` (without `clips/`, `out/` and `node_modules/`) into the other repo, then:

1. `kit.config.json`: list that entry's `.cast` files (with the column count to re-wrap at)
   and, if it has them, flame graph SVGs; set the output file name.
2. `src/data.ts`: the product block, the scenes with their times and narration from that
   entry's voiceover script, and its numbers with sources.
3. `src/scenes/`: one component per scene, built from the kit. Map scene ids to components
   in `src/Video.tsx`.
4. `package.json` needs no change. `src/kit/` should need none either.

Rules the kit assumes: nothing smaller than 28 px, one accent color, a source line under every
number, and the target badge in the header for the whole video.
