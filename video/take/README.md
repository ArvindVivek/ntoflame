# The demo take

The film's demo scenes show one real screen recording of the product: a terminal on an X display inside WSL,
typed by a script, with the product running against the real QNX 8.0 guest. The script also writes a log of
what happened when (keystrokes, marks), so the film can zoom, box and caption exact lines.

Takes are recorded on the Windows PC that runs the QNX guest. The Mac only renders: it needs
`footage/take.mp4`, `footage/take.events.json` and `footage/EDL.json`, all committed in this repo.

## Recording

Needs, in WSL (Ubuntu): `Xvfb xterm tmux xdotool x11-utils ffmpeg node`, and the product built in
`RUN_DIR` (default `~/qnx/ntoflame`).

    GUEST_CPUS=2 ~/bin/qnx-guest.sh start ntoflame 2301
    bash "/mnt/c/.../ntoflame/video/take/demo.sh"      # writes video/footage/take.mp4 + take.events.json
    ~/bin/qnx-guest.sh stop ntoflame

`demo.sh` is the film's script. It sources `lib.sh`, which:

- starts Xvfb `:77` at 2880x1620, a full-screen xterm in the film's colours (JetBrains Mono), and a tmux server
  with `tmux.conf` (status line, pane titles) and a short `$ ` prompt; `rc.sh` adds the `guest` and `ntoflame`
  helpers to that shell;
- `take_split h|v PCT TITLE` makes panes; `take_focus`, `take_title`, `take_clear`, `take_send` (no typing);
- `take_type PANE TEXT` types at `TAKE_TYPE_MIN_MS` to `TAKE_TYPE_MAX_MS` per key with jitter (45 to 110 ms by default;
  `demo.sh` uses 44 to 64, about 17 characters a second), logs one `key` event per key with the line's
  box, then presses Return (`TAKE_NO_ENTER=1` to skip);
- `take_wait_for PANE REGEX [TIMEOUT]` polls `tmux capture-pane` until the text appears;
- `take_mark ID [LABEL] [--line PANE RE | --block PANE RE1 RE2 | --box X Y W H]` logs a named moment, boxed
  around the last line matching RE (or from RE1 to the last line after it matching RE2);
- `take_record_start` / `take_record_stop` run ffmpeg x11grab (lossless-ish capture to /tmp, then x264 CRF 16,
  30 fps, raised in steps until the file is under 60 MB) and write the events;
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

`from`/`to` are seconds or mark ids. Scene ids are those in `src/data.ts`. Each listed scene is drawn in
`src/scenes/Take.tsx` from the parts in `src/kit/demo.tsx` (DemoTake, Camera, Callout, SpeedBadge,
LatencyTimer, ArchPip, Cursor, ClickRipple, StatusBadge); scenes not listed are graphics
(`src/scenes/Graphics.tsx`).

Fitting (`fitSegments` in `src/kit/edl.ts`, run by `scripts/take.mjs` inside `npm run render`, `studio` and
`audit`): each scene's stretches are fitted to its length (the voiced length once `src/voice-timing.json`
exists). Action plays at 1x, sped up to 1.15x at most or slowed to 0.9x at least; waits absorb the rest, sped up
to 12x at most (a speed badge shows on them); spare time holds the last frame for 1.5 s at most. A scene that
cannot fit stops the build with its id and how many seconds are too many or too few: cut a stretch, add a wait,
or re-record.

`npm test` runs the fitting tests (`src/kit/edl.test.ts`).

## Where this take differs from the plan

The plan is section 1.2 of `docs/15-demo-take-films.md` in the planning repo. Each change below was made while
rehearsing against the guest, for the reason given.

- **Pane A is 100 columns, not 76.** ntoflame prints its report, diff and explain output 100 columns wide; at
  76 every line of the report wraps. Pane B keeps its 33 columns.
- **Pane B prints `%N %J`, without `%B`.** `%B` adds a bare number (the id the thread is blocked on) on a second
  row, which means nothing on screen without a lookup. The loop runs `pidin` through `guest` from the host.
- **One border colour (`#4a4038`).** tmux colours only the half of the shared border next to the active pane, so
  an orange active border drew a divider that was orange at the top and grey at the bottom.
- **The pid comes from the launching command (`echo $!`)** instead of a separate `pidin` call: one command
  fewer, and the pid on screen is the one recorded.
- **`record` gets `--remote-out NAME`.** Without it the agent writes into a temporary folder on the target and
  its summary line ends with that long path; with it the line ends with the bare file name. `record` finds its
  agent at `build/qnx/ntoflame-agent`, so the working folder links `build/qnx` as well as `qnx`.
- **The flame graph file is written before the report**, so the report is the last thing on screen when the
  camera dives into its disk-wait line. Ctrl+L clears the pane before the report, before explain and before the
  planted program, as a person would.
- **The `wait-line` mark is `wait-first`, boxed by hand.** The first `[REPLY: waiting on devb-eide]` row is the
  largest; `--line` boxes the last matching row.
- **Browser.** Chromium in kiosk mode (no address bar, no tabs), one window for both visits, raised over the
  terminal and lowered again instead of closed. The search field is clicked rather than reached with `/`: on a
  bare X server with no window manager the page gets the keyboard only after a click inside it.
- **`QNX_TARGET` is set off screen** to the SDK's target tree, as for `evidence/`, so libc's `MsgSend`, `read`
  and `fsync` have names. Without it the report's top lines were unnamed libc addresses and the model's first
  suggestion was about the write-ahead log rather than the page cache.
- **The planted program runs `nftarget spin -t 24`** (24 s, then it prints its own split) and the take shows it
  with `guest cat truth.log`, instead of `-t 0` and `slay`: the truth line is written by the program at the end
  of its own run, not on a signal. The spin recording uses `record`'s default 10 s.
- **`rm -f st1.db*` is not typed before the change**: speedtest1 deletes its old database itself.
- **`diff` is cut with `head -18`** (not 16), so the third changed row, `getPageNormal`, is on screen.
- **Hold marks** (`pidin-hold`, `ai-hold`, `diff-hold`, `truth-hold`) close stretches at a still moment, and
  `status-right` marks the blank end of the status line where the film draws the QNX badge.
- **Rehearsal.** `REHEARSE=1` records 15 s runs and replays the saved reply of `evidence/explain` (no model
  call); because its first run is still going after 15 s, it stops that run off screen before the change. The
  committed take is a full run with one live model call.

- **The guest has 2 vCPUs, not 4** (`GUEST_CPUS=2`). On 2026-12-11 the benchmark's recorded run took 106 to
  127 s on 2 vCPUs and 125 to 144 s on 4, on the same host the same afternoon; fewer seconds of footage means
  less wait to speed up. The shares the film quotes do not depend on it.
- **The terminal is proved to be on top after each browser visit** (`br_behind` in `browser.sh`). Chromium in
  kiosk mode can finish going full screen after the terminal has been raised; on a bare X server its blank page
  then stays on top. The 15:22 try lost its first 255 s to a white frame so. `br_behind` raises the terminal and
  grabs a frame until it is dark (mean brightness under 80 of 255), or stops the take.
- **One off-camera warm-up run** before the take (see the comment in `demo.sh`). It was meant to cure a long
  first run; a probe showed the cache was not the cause (first run 105.6 s, warm run 106.3 s).
- **Why this take's runs are longer than the evidence runs.** The before run took 117.2 s here against 77.4
  to 79.4 s for the same benchmark on 2026-12-02 (12 rounds, `evidence/defects/after_bimodal_root_cause.txt`;
  recording it adds about 0.5 s). Probes on 2026-12-11 ruled out the take itself: the `pidin` loop in pane B (130.9 s
  and 143.8 s with it, 130.5 s and 136.7 s without, on 4 vCPUs) and a cold cache (above). Windows reported 63 %
  CPU load from other work on the PC that afternoon, against an idle PC on 2026-12-02; the guest's vCPUs are
  host threads, so the benchmark ran slower in seconds. The agent samples 499 times a second, so sample counts
  grow with the seconds (58,172 before, 17,263 after, against 38,364 to 38,775 and 14,544 to 14,790 in
  the nine pairs of 2026-12-02, `evidence/defects/after_bimodal_root_cause.txt`), while shares stay put (`getPageNormal` 63.0 % to 0.7 % here, 61.5 to 63.3 % to 0.3 to 0.6 % in the four pairs of
  `evidence/explain-rerun*/diff.txt`). The film therefore quotes the change as shares, and quotes counts only as
  they appear on screen.
- **The flame graph's search reads 64.0 %, the recording 65.2 %.** 37,933 of the 58,172 samples end in
  `[REPLY: waiting on devb-eide]`. The graph leaves out boxes narrower than one pixel (`MIN_FRAME_PX` in
  `host/src/svg.ts`), and its search counts only the boxes it drew, so it misses the thinnest stacks. The
  narration says "about two thirds", which both numbers support.
- **The take is 30.7 MB at CRF 16** (317.6 s, 9,529 frames); `TAKE_MAX_MB` is 60.
- **Edges trimmed in the EDL.** Paragraph 4 starts 1 s after `svg-open`: the browser frame does not change in
  that second (the pointer first moves 2.8 s after it), so nothing visible is skipped at the dive. Paragraph 6
  starts 0.9 s after `svg-close`, behind the "Why QNX" graphic, and paragraph 7 ends 3.4 s after the
  `getPageNormal` row appears, before the "Before and after" graphic. Without these, paragraph 4 had 0.1 s too
  much action footage at 1.15x and the model call and the second recording would have played over 12x.
- **"Where it fits" is a sentence, not a graphic.** The plan had a graphic between paragraphs 1 and 2 (an IDE
  profiler beside one command). The seven take paragraphs have fixed minimum lengths, and with that graphic the
  placeholder voice ran 3:08.5 at the full 10 % speed-up, over the 2:58 limit. Its point, that Momentics
  profiles inside the IDE and ntoflame from a terminal, opens paragraph 2, which shows the terminal.
- **The close card quotes page reads as a share** (63 % of samples, under 1 % after one change, four pairs),
  not "60 % fewer samples": a count of samples is a length of time, which the film does not quote.
- **Zooms on text never go below 1.75x.** The terminal lines here run up to 101 columns (2,100 of the take's
  2,880 px), and fitting a whole line left its 43 px row 28 to 35 px tall on the 1,651 px stage, under the
  40 px a zoom target needs. At 1.75x a row is 43 px; a line wider than the view keeps its left end in view
  (the command or the label), and a callout's outline is clipped to what the camera shows. The search view of
  the flame graph is the one wide shot (1.15x), because it has to show every lit leaf.
- **Paragraph 6 shows one callout at a time.** The two marks of the model's reply land 12 ms apart, so the
  second zoom and callout ("one change proposed") start 2.6 s after `sug-try` (`"sug-try+2.6"`); together they
  were three overlays and the second pill sat on the first boxed line.
- **Overlays sit on blank rows, never on output.** Each callout on the terminal names a blank row of the take
  (`row` in `Take.tsx`, measured on the frames of its hold), and its pill fits inside that 43 px row. Where text
  rows lie between the pill and its line, the leader runs down a blank column between text columns (`x`). The
  outline spans the line's own row: glyphs fill offsets 6 to 41 of a row, so its edges use the blank top of the
  row and of the next one, and never strike a neighbouring line. The model-call timer sits on the tmux status
  line, in its blank stretch before the guest name, and the zoom on the reply's "Try" lines keeps the status
  line in view. While the camera is zoomed, the other tmux pane (divider at x 2,134) is dimmed, so words cut at
  the view edge never read as output.
- **Numbers do not count up.** Counters and cards show their final value from their first frame (a fade, no
  count-up), so no frame shows a value that was not measured.

Kit changes taken from the other entries' films while building this one: mark offsets (`"svg-open+1"`),
`since`, short freezes and the stage rule in the layout audit (from `replug-qnx`), the take-order check in
`scripts/take.mjs`, and the audit's guard against Windows' `kill EPERM` (from `valkey-qnx`). The Valkey fix for
overlays that read sparse values (hold the last reading across a gap) has no counterpart here: this film's
overlays (callouts, the speed badge, the model-call timer) read no values between marks.

The scene lengths come from the voice, so `fitSegments` sets the playback rates. The take's actions play at 0.9x
to 1.15x and its waits at up to 12x, with the speed badge on screen whenever a wait is sped up.
