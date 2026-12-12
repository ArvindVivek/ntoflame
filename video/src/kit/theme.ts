// One place for the look: colors, type scale, spacing and motion. Entries share this file unchanged.
import { Easing, interpolate } from 'remotion';

export const FPS = 30;
export const W = 1920;
export const H = 1080;

export const color = {
  bg: '#110f0d',
  panel: '#1b1815',
  panelHi: '#25201b',
  line: '#3d352c',
  ink: '#f1ebe2',
  muted: '#a99f93',
  faint: '#6f665c',
  accent: '#f29a4a', // the one accent
  accentInk: '#1f160c',
  wait: '#8fa2b6', // "blocked" blue-gray, taken from the flame graphs
  pass: '#86c995',
  fail: '#e77b6a',
};

export const font = {
  sans: 'Inter, system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace',
};

// Nothing on screen goes below `small`.
export const type = { small: 28, body: 34, lead: 44, title: 68, hero: 132 };

export const space = { margin: 80, gap: 28, radius: 18 };

// Layout bands: header, content, captions.
export const band = {
  headerY: 30,
  headerH: 60,
  contentTop: 116,
  contentBottom: 900,
  stageBottom: 929, // on the take, the stage runs from the top of the frame to here (STAGE in kit/demo.tsx)
  captionTop: 916,
  captionBottom: 1056,
};
export const contentH = band.contentBottom - band.contentTop;
export const contentW = W - 2 * space.margin;

export const brand = {
  // Official art supplied by the owner lives in video/assets/brand/ and is copied to public/brand/ by prep.
  qnxLogo: 'qnx-logo.png',
  // The file is a 460 px square with transparent padding; this is the box the wordmark occupies.
  qnxLogoBox: { size: 460, x: 8, y: 153, w: 444, h: 154 },
};

export const easeOut = Easing.out(Easing.cubic);
export const easeInOut = Easing.inOut(Easing.cubic);

/** 0 to 1 over `dur` frames starting at `start`, ease-out. */
export const tw = (frame: number, start: number, dur = 16, easing: (n: number) => number = easeOut) =>
  interpolate(frame, [start, start + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing });

/** Visible between `from` and `to`, fading over `d` frames at each end. */
export const fade = (frame: number, from: number, to: number, d = 12) => Math.min(tw(frame, from, d), 1 - tw(frame, to - d, d));

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const sec = (s: number) => Math.round(s * FPS);
