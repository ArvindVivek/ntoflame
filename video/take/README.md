# The demo take

The film's demo scenes show one real screen recording of the product: a terminal on an X display inside WSL,
typed by a script, with the product running against the real QNX 8.0 guest. The script also writes a log of
what happened when (keystrokes, marks), so the film can zoom, box and caption exact lines.

Takes are recorded on the Windows PC that runs the QNX guest. The Mac only renders: it needs
`footage/take.mp4`, `footage/take.events.json` and `footage/EDL.json`, all committed in this repo.

## Recording

Needs, in WSL (Ubuntu): `Xvfb xterm tmux xdotool x11-utils ffmpeg node`, and the product built in
`RUN_DIR` (default `~/qnx/ntoflame`).

    GUEST_CPUS=4 ~/bin/qnx-guest.sh start ntoflame 2301
    bash "/mnt/c/.../ntoflame/video/take/demo.sh"      # writes video/footage/take.mp4 + take.events.json
    ~/bin/qnx-guest.sh stop ntoflame

`demo.sh` is the film's script. It sources `lib.sh`, which:

- starts Xvfb `:77` at 2880x1620, a full-screen xterm in the film's colours (JetBrains Mono), and a tmux server
  with `tmux.conf` (status line, pane titles) and a short `$ ` prompt; `rc.sh` adds the `guest` and `ntoflame`
  helpers to that shell;
- `take_split h|v PCT TITLE` makes panes; `take_focus`, `take_title`, `take_clear`, `take_send` (no typing);
- `take_type PANE TEXT` types at 45-110 ms per key with jitter, logs one `key` event per key with the line's
  box, then presses Return (`TAKE_NO_ENTER=1` to skip);
- `take_wait_for PANE REGEX [TIMEOUT]` polls `tmux capture-pane` until the text appears;
- `take_mark ID [LABEL] [--line PANE RE | --block PANE RE1 RE2 | --box X Y W H]` logs a named moment, boxed
  around the last line matching RE (or from RE1 to the last line after it matching RE2);
- `take_record_start` / `take_record_stop` run ffmpeg x11grab (lossless-ish capture to /tmp, then x264 CRF 16,
  30 fps, raised in steps until the file is under 100 MB) and write the events;
- an EXIT trap kills ffmpeg, xterm, tmux and Xvfb. On failure it keeps the temp folder with each pane's text
  and a `failed.png` screenshot.

Settings are environment variables at the top of `lib.sh` (`TAKE_OUT`, `RUN_DIR`, `TAKE_CRF`, theme colours).

### Timing accuracy

t0 is the wallclock time of the first captured frame, read from ffmpeg (`-use_wallclock_as_timestamps 1
-debug_ts`); events use bash `$EPOCHREALTIME` on the same clock. `sync-check.sh` (no guest needed) types 30
isolated keys and finds the frame where each lands: frame time minus event time was 13 to 48 ms (median 26),
which is one frame of quantisation (33 ms) plus about 13 ms for X and xterm to draw. Events are within about
1.5 frames of the picture.

## take.events.json

    { "take": "take.mp4", "width": 2880, "height": 1620, "seconds": 26.5,
      "events": [
        { "t": 1.234, "kind": "key",   "x": 24, "y": 102, "w": 1638, "h": 39 },
        { "t": 3.450, "kind": "mark",  "id": "uname", "box": [24, 141, 1638, 39] } ] }

`t` is seconds from the first frame. Boxes are take pixels. Kinds: `key`, `mark`, and `move`/`click` (pointer;
not produced by the terminal take). The type is `TakeEvents` in `src/kit/edl.ts`.

## footage/EDL.json

Written by hand after recording: which stretches of the take each scene shows.

    { "scenes": {
        "demo": [
          { "from": 0,           "to": "rec-start", "kind": "action" },
          { "from": "rec-start", "to": "rec-done",  "kind": "wait" },
          { "from": "rec-done",  "to": "pidin",     "kind": "action" } ] } }

`from`/`to` are seconds or mark ids. Scene ids are those in `src/data.ts`. Scenes not listed keep their
existing picture; listed scenes can use `<DemoScene id="demo"/>` (`src/kit/DemoScene.tsx`) or their own layout
from `src/kit/demo.tsx` (DemoTake, Camera, Callout, SpeedBadge, LatencyTimer, ArchPip, Cursor, ClickRipple).

Fitting (`fitSegments` in `src/kit/edl.ts`, run by `scripts/take.mjs` inside `npm run render`, `studio` and
`audit`): each scene's stretches are fitted to its length (the voiced length once `src/voice-timing.json`
exists). Action plays at 1x, sped up to 1.15x at most or slowed to 0.9x at least; waits absorb the rest, sped up
to 12x at most (a speed badge shows on them); spare time holds the last frame for 1.5 s at most. A scene that
cannot fit stops the build with its id and how many seconds are too many or too few: cut a stretch, add a wait,
or re-record.

`npm test` runs the fitting tests (`src/kit/edl.test.ts`). The `TakeTest` composition (`src/kit/TakeTest.tsx`)
renders the smoke take from `demo.sh` with every overlay, as a pipeline check; it is not part of the film.
