// The take: one continuous real screen recording of the product (footage/take.mp4, recorded by
// video/take/demo.sh), shown large in demo scenes with motion drawn over it. Ported from
// hackathon-kit/templates/video/motion/src/demo.tsx: colours and fonts from theme.ts, scene lengths from the
// voiced timeline (scripts/take.mjs fits footage/EDL.json and writes src/generated/take.json; never edit it).
// Usage in a scene (scene = its id in src/data.ts):
//   <DemoTake scene="demo">
//     <Camera auto />  <SpeedBadge />  <ClickRipple />
//     <Callout at="rec-done" text="3,988 samples in 4 s" />
//     <LatencyTimer from="rec-start" to="rec-done" />
//     <ArchPip steps={[{ id: 'host', label: 'Host CLI', at: 0 }, { id: 'agent', label: 'QNX agent', at: 'rec-start' }]} />
//   </DemoTake>
// <Camera> must be a direct child of <DemoTake>. Overlays work in take pixels and follow the camera.
// `fit` instead of `scene` plays a fit computed elsewhere.
// ntoflame changes (docs/15 of the planning repo): the take plays on a fixed stage, 1651x929 px top-centred, so
// the tmux status line is the film's header and the bottom 150 px stay free; <StatusBadge> puts the QNX logo
// into the status line; the dive (<Camera diveOut/diveIn>) pushes through a terminal line into the browser;
// overlays that fall back inside the picture keep clear of the status line.
import React, { createContext, useContext, useMemo } from 'react';
import { AbsoluteFill, Freeze, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame } from 'remotion';
import raw from '../generated/take.json';
import { markOf, resolveTime } from './edl';
import type { Edl, Fit, Piece, TakeEvent, TakeEvents } from './edl';
import { band, color, font, FPS, H, type, W } from './theme';
import { QnxLogo } from './UI';

export const DEMO = raw as unknown as { events: TakeEvents | null; edl: Edl | null; fits: Record<string, Fit> };
/** True when the scene with this id has footage from the take (an EDL entry that fit). */
export const hasTake = (id: string) => !!DEMO.events && !!DEMO.fits[id]?.ok;

const SAFE_BOTTOM = H - 150; // the bottom 150 px stay free for subtitles
const FONT = font.sans;
const ACCENT = color.accent;
const ACCENT_RGB = '242,154,74';
const INK = 'rgba(17,15,13,0.92)';
const DONE = 'rgba(38,92,56,0.95)';
const SPRING = { damping: 200, stiffness: 110 }; // soft, no overshoot
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const fade = (t: number, start: number, end: number, ramp = 0.25) =>
  interpolate(t, [start, start + ramp, Math.max(start + ramp, end - ramp), end], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

type Rect = { x: number; y: number; w: number; h: number };
type Cam = { cx: number; cy: number; s: number };
export type FrameKind = 'stage' | 'window' | 'browser' | 'phone' | 'none';

// ---------- layout: the take sits large and centred under the header band ----------
const TAKE_H = Math.round(0.8 * H); // owner rule: the take is at least 80% of the frame height
const RIM = 3; // window frame
const BAR = 46; // browser title bar
const BEZEL = 16; // phone bezel
const TOP = band.headerY + band.headerH + 10;
/** The stage: where every take paragraph plays, fixed, top-centred, 86 % of the frame height. */
export const STAGE: Rect = { x: (W - 1651) / 2, y: 0, w: 1651, h: 929 };
/** Below the status line and the pane titles: where in-picture overlays start. */
const CLEAR_TOP = 64;
function layout(kind: FrameKind, tw: number, th: number): { outer: Rect; area: Rect } {
  const ar = tw / th;
  if (kind === 'stage') {
    const h = STAGE.w / ar <= STAGE.h ? STAGE.w / ar : STAGE.h;
    const area = { x: (W - h * ar) / 2, y: 0, w: h * ar, h };
    return { outer: area, area };
  }
  if (kind === 'window' || kind === 'none') {
    let h = TAKE_H;
    let w = h * ar;
    if (w > W - 80) [w, h] = [W - 80, (W - 80) / ar];
    const area = { x: (W - w) / 2, y: TOP + RIM, w, h };
    const outer = kind === 'none' ? area : { x: area.x - RIM, y: area.y - RIM, w: w + 2 * RIM, h: h + 2 * RIM };
    return { outer, area };
  }
  if (kind === 'browser') {
    let h = TAKE_H;
    let w = h * ar;
    if (w > W - 80) [w, h] = [W - 80, (W - 80) / ar];
    const outer = { x: (W - w) / 2, y: TOP, w, h: h + BAR };
    return { outer, area: { x: outer.x, y: outer.y + BAR, w, h } };
  }
  const h = 920 - 2 * BEZEL; // phone: 85% of the frame height
  const w = h * ar;
  const outer = { x: (W - w) / 2 - BEZEL, y: (H - 920) / 2, w: w + 2 * BEZEL, h: 920 };
  return { outer, area: { x: outer.x + BEZEL, y: outer.y + BEZEL, w, h } };
}

// ---------- take time <-> scene time ----------
function takeAt(pieces: Piece[], sec: number): { take: number; rate: number } {
  for (const p of pieces) if (sec < p.sceneTo) return { take: p.takeFrom + Math.max(0, sec - p.sceneFrom) * p.rate, rate: p.rate };
  const last = pieces[pieces.length - 1];
  return { take: last ? last.takeTo : 0, rate: 0 }; // the hold at the end
}
function sceneOf(pieces: Piece[], t: number): number | null {
  for (const p of pieces) if (p.rate > 0 && t >= p.takeFrom - 1e-6 && t <= p.takeTo + 1e-6) return p.sceneFrom + (t - p.takeFrom) / p.rate;
  return null;
}

// ---------- camera ----------
/** A zoom at a take time or mark. `box` (take pixels) overrides the mark's box; with neither it zooms the centre. */
export type Zoom = { at: number | string; box?: [number, number, number, number]; scale?: number; hold?: number };
export type CameraProps = {
  auto?: boolean;
  zooms?: Zoom[];
  /**
   * Terminal takes: the take x of each pane's column 0 (left edge first). A zoom then keeps the column 0 of the
   * box's pane at the view's left edge and crops the line's tail, so a line never starts mid-word; the dive keeps
   * that left edge as it pushes in.
   */
  cols?: number[];
  /** The dive, first half: over the scene's last DIVE_OUT seconds the camera keeps pushing into this mark's box. */
  diveOut?: string;
  /** The dive, second half: the scene opens close on this mark's box and springs out to the whole take. */
  diveIn?: string;
  /** Open already close on this mark's box (where the previous take scene ended, across a hard cut). */
  openOn?: string;
  openScale?: number;
  openHold?: number;
};
/** Zoom and pan on the take. Renders nothing itself: <DemoTake> reads its props (keep it a direct child). */
export const Camera: React.FC<CameraProps> = () => null;

type CamKey = { at: number; fast?: boolean } & Cam; // scene seconds
export const DIVE_OUT = 1.1; // seconds of the final push
export const DIVE_BLUR = 4; // frames of blur and flash on each side of the cut (8 in all)
const ZOOM = 1.6;
const MIN_HOLD = 2.5; // owner rule: a zoom holds at least 2.5 s once it has settled
const SETTLE = 0.8; // about how long the spring takes to arrive
const LEAD = 0.35; // start moving a little before the action

function clampCam(c: Cam, tw: number, th: number): Cam {
  const s = Math.max(1, c.s);
  const hw = tw / (2 * s);
  const hh = th / (2 * s);
  return { s, cx: clamp(c.cx, hw, tw - hw), cy: clamp(c.cy, hh, th - hh) };
}
/**
 * The least zoom on a box of text: a 43 px terminal row of the 2880 px take is then 43 px tall on the 1651 px
 * stage, above the 40 px a zoom target needs to be read without pausing (docs/15, checklist).
 */
const LINE_S = 1.75;
function boxScale(w: number, h: number, ev: TakeEvents, max = 2.2) {
  return clamp(Math.min((0.8 * ev.width) / Math.max(1, w), (0.75 * ev.height) / Math.max(1, h)), Math.min(LINE_S, max), max);
}
/** The camera on a box at scale s; a box wider than the view keeps its left end (where a line starts) in view. */
function boxCam(b: readonly number[], s: number, ev: TakeEvents, cols?: number[]): Cam {
  const vw = ev.width / s;
  if (cols?.length) {
    const a = Math.max(0, ...cols.filter((c) => c <= b[0]));
    return { cx: a + vw / 2, cy: b[1] + b[3] / 2, s };
  }
  const cx = b[2] > vw * 0.98 ? b[0] - 0.01 * vw + vw / 2 : b[0] + b[2] / 2;
  return { cx, cy: b[1] + b[3] / 2, s };
}

function cameraKeys(props: CameraProps | null, pieces: Piece[], ev: TakeEvents): CamKey[] {
  const full: Cam = { cx: ev.width / 2, cy: ev.height / 2, s: 1 };
  if (!props) return [{ at: 0, ...full }];
  type Target = { t: number; last: number; cam: Cam; hold: number };
  const targets: Target[] = [];
  if (props.zooms?.length) {
    for (const z of props.zooms) {
      const t = sceneOf(pieces, resolveTime(z.at, ev));
      if (t === null) continue;
      const mark = markOf(z.at, ev);
      const box = z.box ?? (mark?.kind === 'mark' ? mark.box : undefined);
      const cam = box ? boxCam(box, z.scale ?? boxScale(box[2], box[3], ev), ev, props.cols) : { cx: full.cx, cy: full.cy, s: z.scale ?? ZOOM };
      targets.push({ t, last: t, cam, hold: Math.max(MIN_HOLD, z.hold ?? MIN_HOLD) });
    }
  } else if (props.auto) {
    let typing: Target | null = null;
    for (const e of ev.events) {
      const t = sceneOf(pieces, e.t);
      if (t === null) continue;
      if (e.kind === 'key') {
        const cam = { cx: e.x + e.w / 2, cy: e.y + e.h / 2, s: boxScale(e.w, e.h, ev, ZOOM) };
        if (typing && t - typing.last < 1.5 && Math.abs(typing.cam.cy - cam.cy) < 4) typing.last = t;
        else targets.push((typing = { t, last: t, cam, hold: MIN_HOLD }));
        continue;
      }
      if (e.kind === 'click') targets.push({ t, last: t, cam: { cx: e.x, cy: e.y, s: ZOOM }, hold: MIN_HOLD });
      if (e.kind === 'mark' && e.box) targets.push({ t, last: t, cam: boxCam(e.box, boxScale(e.box[2], e.box[3], ev), ev, props.cols), hold: MIN_HOLD });
    }
  }
  let open: Cam | null = null;
  if (props.openOn) {
    const m = ev.events.find((e) => e.kind === 'mark' && e.id === props.openOn);
    const b = m?.kind === 'mark' ? m.box : undefined;
    if (b) {
      open = boxCam(b, props.openScale ?? boxScale(b[2], b[3], ev), ev, props.cols);
      targets.push({ t: 0, last: 0, cam: open, hold: Math.max(0, (props.openHold ?? MIN_HOLD) - SETTLE) });
    }
  }
  targets.sort((a, b) => a.t - b.t);
  // Nearby targets share one zoom: the camera pans between them instead of zooming out and back in.
  const keys: CamKey[] = [{ at: 0, ...full }];
  let end = -Infinity;
  for (const tg of targets) {
    const at = Math.max(0, tg.t - LEAD);
    const cam = clampCam(tg.cam, ev.width, ev.height);
    if (at > end + SETTLE) {
      if (keys.length > 1) keys.push({ at: end, ...full });
    } else if (keys.length > 1 && keys[keys.length - 1].at >= at) {
      continue; // same moment as the last key: keep the first
    }
    keys.push({ at, ...cam });
    end = Math.max(end, at + SETTLE + tg.hold, tg.last + 1.6);
  }
  if (keys.length > 1) keys.push({ at: end, ...full });
  if (open) keys.shift(); // the first key is the opening close-up itself, not a spring into it
  if (props.diveIn) {
    const m = ev.events.find((e) => e.kind === 'mark' && e.id === props.diveIn);
    const b = m?.kind === 'mark' ? m.box : undefined;
    if (b) {
      keys[0] = { ...keys[0], fast: true };
      keys.unshift({ at: 0, ...clampCam({ cx: b[0] + b[2] / 2, cy: b[1] + b[3] / 2, s: 3.2 }, ev.width, ev.height) });
    }
  }
  return keys;
}

function camAt(keys: CamKey[], frame: number, tw: number, th: number, anchored = false): Cam {
  let from: Cam = keys[0];
  let to: Cam = keys[0];
  let t0 = 0;
  // Anchored (terminal): blend the view's left edge, not its centre, so a move between two views that both start at
  // column 0 keeps column 0 in view the whole way (a centre blend under a changing zoom swings the edge inward).
  const mix = (a: Cam, b: Cam, p: number): Cam => {
    const s = a.s * Math.pow(b.s / a.s, p);
    const cy = a.cy + (b.cy - a.cy) * p;
    if (!anchored) return { cx: a.cx + (b.cx - a.cx) * p, cy, s };
    const la = a.cx - tw / (2 * a.s);
    const lb = b.cx - tw / (2 * b.s);
    return { cx: la + (lb - la) * p + tw / (2 * s), cy, s };
  };
  let fast = false;
  const prog = (f: number) => spring({ frame: f, fps: FPS, config: fast ? FAST : SPRING });
  for (let k = 1; k < keys.length && keys[k].at * FPS <= frame; k++) {
    from = mix(from, to, prog(keys[k].at * FPS - t0));
    to = keys[k];
    fast = !!keys[k].fast;
    t0 = keys[k].at * FPS;
  }
  return clampCam(mix(from, to, prog(frame - t0)), tw, th);
}
const FAST = { damping: 200, stiffness: 240 };

/** The push at the end of a diveOut scene: the scale grows (ease-in) toward the box centre. */
function diveOutCam(c: Cam, box: [number, number, number, number] | undefined, p: number, tw: number, th: number, anchored = false): Cam {
  if (!box || p <= 0) return c;
  const e = p * p * p;
  const q = Math.min(1, 2 * p);
  const s = c.s * (1 + 4 * e);
  const ty = box[1] + box[3] / 2;
  // Anchored (terminal): the view's left edge stays where it is, so the line's first column stays on screen.
  const tx = anchored ? c.cx - tw / (2 * c.s) + tw / (2 * s) : box[0] + box[2] / 2;
  return clampCam({ cx: anchored ? tx : c.cx + (tx - c.cx) * q, cy: c.cy + (ty - c.cy) * q, s }, tw, th);
}

// ---------- context ----------
type TakeCtx = {
  takeTime: number;
  rate: number;
  toScreen: (x: number, y: number) => [number, number];
  events: TakeEvents;
  sceneTime: number;
  /** Scene seconds when the take reached take time t, or null when that moment is not in this scene. */
  sceneOf: (t: number) => number | null;
  area: Rect;
  outer: Rect;
  cam: Cam;
  /** Screen pixels per take pixel at the current zoom. */
  px: number;
  pieces: Piece[];
};
const Ctx = createContext<TakeCtx | null>(null);
export function useTake(): TakeCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTake() must be used inside <DemoTake>');
  return c;
}

// ---------- DemoTake ----------
export const DemoTake: React.FC<{ scene?: string; fit?: Fit; frame?: FrameKind; children?: React.ReactNode }> = ({ scene, fit: fitProp, frame: kindProp, children }) => {
  const f = useCurrentFrame();
  const ev = DEMO.events;
  const fit = fitProp ?? (scene ? DEMO.fits[scene] : undefined);
  const camProps = useMemo(() => {
    const el = React.Children.toArray(children).find((c) => React.isValidElement(c) && c.type === Camera);
    return el ? ((el as React.ReactElement<CameraProps>).props ?? {}) : null;
  }, [children]);
  const keys = useMemo(() => (ev && fit?.ok ? cameraKeys(camProps, fit.pieces, ev) : []), [camProps, ev, fit]);
  if (!ev || !fit?.ok) return null;
  const kind: FrameKind = kindProp ?? (ev.height > ev.width ? 'phone' : 'stage');
  const { outer, area } = layout(kind, ev.width, ev.height);
  const sceneTime = f / FPS;
  const { take, rate } = takeAt(fit.pieces, sceneTime);
  const total = fit.pieces[fit.pieces.length - 1].sceneTo + fit.holdSeconds;
  let cam = camAt(keys, f, ev.width, ev.height, !!camProps?.cols?.length);
  // The dive: blur and a warm flash over the last frames of the diveOut scene and the first of the diveIn scene.
  let veil = 0;
  if (camProps?.diveOut) {
    const m = ev.events.find((e) => e.kind === 'mark' && e.id === camProps.diveOut);
    cam = diveOutCam(cam, m?.kind === 'mark' ? m.box : undefined, clamp((sceneTime - (total - DIVE_OUT)) / DIVE_OUT, 0, 1), ev.width, ev.height, !!camProps.cols?.length);
    veil = Math.max(veil, clamp((f - (total * FPS - DIVE_BLUR)) / DIVE_BLUR, 0, 1));
  }
  if (camProps?.diveIn) veil = Math.max(veil, clamp(1 - f / DIVE_BLUR, 0, 1));
  const k = area.w / ev.width;
  const px = k * cam.s;
  const toScreen = (x: number, y: number): [number, number] => [area.x + area.w / 2 + (x - cam.cx) * px, area.y + area.h / 2 + (y - cam.cy) * px];
  const value: TakeCtx = { takeTime: take, rate, toScreen, events: ev, sceneTime, sceneOf: (t) => sceneOf(fit.pieces, t), area, outer, cam, px, pieces: fit.pieces };
  const src = staticFile(`footage/${ev.take}`);
  const last = fit.pieces[fit.pieces.length - 1];
  const holdFrom = Math.round(last.sceneTo * FPS);
  const still = (t: number) => (
    <Freeze frame={0}>
      <OffthreadVideo src={src} trimBefore={Math.max(0, Math.round(t * FPS) - 1)} muted style={{ width: '100%', height: '100%', display: 'block' }} />
    </Freeze>
  );
  // A piece with rate 0 is a short freeze (edl.ts, `freeze`): a still of its frame.
  const video = (p: Piece) => (p.rate === 0 ? still(p.takeFrom) : (
    <OffthreadVideo src={src} trimBefore={Math.round(p.takeFrom * FPS)} playbackRate={p.rate} muted={!p.audio} style={{ width: '100%', height: '100%', display: 'block' }} />
  ));
  const radius = kind === 'phone' ? 46 : kind === 'browser' ? '0 0 12px 12px' : kind === 'window' ? 10 : kind === 'stage' ? '0 0 10px 10px' : 8;
  return (
    <Ctx.Provider value={value}>
      <AbsoluteFill data-audit="take">
        <DeviceFrame kind={kind} outer={outer} />
        <div style={{ position: 'absolute', left: area.x, top: area.y, width: area.w, height: area.h, overflow: 'hidden', background: '#000', borderRadius: radius, filter: veil > 0 ? `blur(${(veil * 14).toFixed(1)}px)` : undefined }}>
          <div style={{ position: 'absolute', left: area.w / 2 - cam.cx * px, top: area.h / 2 - cam.cy * px, width: ev.width * px, height: ev.height * px }}>
            {fit.pieces.map((p, n) => {
              const from = Math.round(p.sceneFrom * FPS);
              const dur = Math.round(p.sceneTo * FPS) - from;
              return dur > 0 ? (
                <Sequence key={n} from={from} durationInFrames={dur} layout="none">
                  {video(p)}
                </Sequence>
              ) : null;
            })}
            {fit.holdSeconds > 0 ? (
              <Sequence from={holdFrom} layout="none">
                {still(last.takeTo)}
              </Sequence>
            ) : null}
          </div>
        </div>
        {veil > 0 ? <div style={{ position: 'absolute', left: area.x, top: area.y, width: area.w, height: area.h, background: `rgba(${ACCENT_RGB},${(0.35 * veil).toFixed(3)})` }} /> : null}
        {children}
      </AbsoluteFill>
    </Ctx.Provider>
  );
};

/** A thin neutral frame: no window buttons, no logos. */
const DeviceFrame: React.FC<{ kind: FrameKind; outer: Rect }> = ({ kind, outer }) => {
  if (kind === 'none' || kind === 'stage') return null;
  const box: React.CSSProperties = { position: 'absolute', left: outer.x, top: outer.y, width: outer.w, height: outer.h, boxSizing: 'border-box' };
  if (kind === 'phone') return <div style={{ ...box, borderRadius: 62, background: '#05060c', boxShadow: '0 30px 80px rgba(0,0,0,0.45), inset 0 0 0 2px #2a2e44' }} />;
  if (kind === 'window') return <div style={{ ...box, borderRadius: 13, background: color.line, boxShadow: '0 28px 70px rgba(0,0,0,0.55)' }} />;
  return (
    <div style={{ ...box, borderRadius: 12, background: color.panelHi, boxShadow: '0 28px 70px rgba(0,0,0,0.55)', border: `1px solid ${color.line}` }}>
      <div style={{ height: BAR, display: 'flex', alignItems: 'center', padding: '0 18px' }}>
        <div style={{ flex: 1, maxWidth: 560, height: 26, borderRadius: 13, background: color.panel }} />
      </div>
    </div>
  );
};

/** Clips overlays that live on the take (cursor, ripples) to the visible take area. */
const OnTake: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { area } = useTake();
  return (
    <div style={{ position: 'absolute', left: area.x, top: area.y, width: area.w, height: area.h, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: -area.x, top: -area.y, width: W, height: H }}>{children}</div>
    </div>
  );
};

// ---------- cursor, clicks, typing ----------
const smooth = (p: number) => p * p * (3 - 2 * p);

/** A clean vector arrow that follows the recorded pointer (browser stretches; a terminal take has no pointer). */
export const Cursor: React.FC = () => {
  const { takeTime, toScreen, events, cam } = useTake();
  const pts = useMemo(() => events.events.filter((e): e is Extract<TakeEvent, { kind: 'move' | 'click' }> => e.kind === 'move' || e.kind === 'click'), [events]);
  if (pts.length === 0 || takeTime < pts[0].t - 0.2) return null;
  let i = 0;
  while (i + 1 < pts.length && pts[i + 1].t <= takeTime) i++;
  const a = pts[i];
  const b = pts[i + 1];
  let x = a.x;
  let y = a.y;
  // Events arrive ~30 a second while the pointer moves; a longer gap means it was resting.
  if (b && b.t - a.t < 0.25) {
    const p = smooth(clamp((takeTime - a.t) / (b.t - a.t), 0, 1));
    x = a.x + (b.x - a.x) * p;
    y = a.y + (b.y - a.y) * p;
  }
  const lastClick = [...pts.slice(0, i + 1)].reverse().find((e) => e.kind === 'click');
  const press = lastClick && takeTime - lastClick.t < 0.18 ? 0.86 : 1;
  const [sx, sy] = toScreen(x, y);
  const size = 34 * Math.sqrt(cam.s) * press;
  return (
    <OnTake>
      <svg width={size} height={size * 1.4} viewBox="0 0 20 28" style={{ position: 'absolute', left: sx - size * 0.08, top: sy - size * 0.05, filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.35))', overflow: 'visible' }}>
        <path d="M1.5 1.5 L1.5 22 L6.8 17.2 L10.6 26 L14 24.5 L10.3 15.9 L17.5 15.9 Z" fill="#11131f" stroke="#fff" strokeWidth={1.6} strokeLinejoin="round" />
      </svg>
    </OnTake>
  );
};

/** An expanding ring at every click, plus (unless `typing` is false) a soft focus ring on the line while it is typed. */
export const ClickRipple: React.FC<{ typing?: boolean }> = ({ typing = true }) => {
  const { sceneTime, sceneOf: so, toScreen, events, cam, px } = useTake();
  const spans = useMemo(() => {
    const out: { t0: number; t1: number; box: [number, number, number, number] }[] = [];
    for (const e of events.events) {
      if (e.kind !== 'key' || !typing) continue;
      const prev = out[out.length - 1];
      if (prev && e.t - prev.t1 < 1.5 && prev.box[1] === e.y && prev.box[0] === e.x) prev.t1 = e.t;
      else out.push({ t0: e.t, t1: e.t, box: [e.x, e.y, e.w, e.h] });
    }
    return out;
  }, [events, typing]);
  const rings: React.ReactNode[] = [];
  events.events.forEach((e, n) => {
    if (e.kind !== 'click') return;
    const s = so(e.t);
    if (s === null) return;
    const age = sceneTime - s;
    if (age < 0 || age > 0.7) return;
    const p = age / 0.7;
    const r = (14 + 56 * (1 - (1 - p) ** 3)) * Math.sqrt(cam.s);
    const [x, y] = toScreen(e.x, e.y);
    rings.push(
      <div key={`c${n}`} style={{ position: 'absolute', left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: '50%', border: `4px solid ${ACCENT}`, boxShadow: '0 0 0 2px rgba(255,255,255,0.85)', background: `rgba(${ACCENT_RGB},${0.25 * (1 - p)})`, opacity: 1 - p }} />,
    );
  });
  spans.forEach((sp, n) => {
    const s0 = so(sp.t0);
    const s1 = so(sp.t1) ?? s0;
    if (s0 === null || s1 === null) return;
    const o = fade(sceneTime, s0 - 0.1, s1 + 0.7, 0.2);
    if (o <= 0) return;
    const [x, y] = toScreen(sp.box[0], sp.box[1]);
    const pad = 6;
    rings.push(
      <div key={`k${n}`} style={{ position: 'absolute', left: x - pad, top: y - pad, width: sp.box[2] * px + 2 * pad, height: sp.box[3] * px + 2 * pad, borderRadius: 10, border: `3px solid ${ACCENT}`, boxShadow: `0 0 18px 4px rgba(${ACCENT_RGB},0.4)`, opacity: o }} />,
    );
  });
  return <OnTake>{rings}</OnTake>;
};

// ---------- labels ----------
/** Slot n of a stack in the margin right of the frame, or null when the take leaves no room there. */
function sideSlot(outer: Rect, n: number): Rect | null {
  const margin = W - (outer.x + outer.w);
  if (margin < 250) return null;
  const w = Math.min(280, margin - 36);
  return { x: outer.x + outer.w + (margin - w) / 2, y: outer.y + 10 + n * 150, w, h: 130 };
}
// The rim keeps the pill visible on the dark backdrop and on dark footage.
const pill: React.CSSProperties = { background: INK, color: color.ink, fontFamily: FONT, fontWeight: 650, borderRadius: 14, whiteSpace: 'nowrap', boxShadow: '0 8px 24px rgba(0,0,0,0.45), inset 0 0 0 2px rgba(255,255,255,0.16)' };

/** "N× speed" while the current piece plays faster than real time. Honesty rule: every sped-up stretch is labeled. */
export const SpeedBadge: React.FC = () => {
  const { rate, area, outer, pieces, sceneTime } = useTake();
  if (!(rate > 1.05)) return null;
  const p = pieces.find((q) => sceneTime >= q.sceneFrom && sceneTime < q.sceneTo);
  const o = p ? fade(sceneTime, p.sceneFrom, p.sceneTo, 0.15) : 1;
  const label = rate < 2 ? rate.toFixed(1) : String(Math.round(rate));
  const slot = sideSlot(outer, 1);
  const place: React.CSSProperties = slot ? { left: slot.x, top: slot.y, width: slot.w, boxSizing: 'border-box', justifyContent: 'center' } : { right: W - (area.x + area.w) + 18, top: area.y + CLEAR_TOP };
  return (
    <div style={{ ...pill, position: 'absolute', ...place, fontSize: 30, padding: '10px 18px', display: 'flex', alignItems: 'center', gap: 10, opacity: o }}>
      <svg width={26} height={26} viewBox="0 0 24 24"><path d="M4 5l8 7-8 7V5zm8 0l8 7-8 7V5z" fill={ACCENT} /></svg>
      {label}× speed
    </div>
  );
};

/** Real elapsed take time between two marks, ticking in take time so it stays true when the footage is sped up. */
/** The take's status row in take px (top y, height) and the x the badge must end before, so the badge sits on that bar and not on output. */
export type StatusDock = { y: number; h: number; maxX: number };
export const LatencyTimer: React.FC<{ from: string; to: string; label?: string; corner?: 'top-left' | 'top-right'; below?: number; dock?: StatusDock }> = ({ from, to, label = 'Real time', corner = 'top-left', below = 0, dock }) => {
  const { takeTime, events, area, outer, sceneOf: so, sceneTime, toScreen, px } = useTake();
  const t0 = resolveTime(from, events);
  const t1 = resolveTime(to, events);
  const start = so(t0);
  if (start === null || sceneTime < start - 0.2) return null;
  const done = takeTime >= t1;
  const v = clamp(takeTime - t0, 0, t1 - t0);
  const slot = sideSlot(outer, 0);
  const icon = (
    <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke={done ? '#fff' : ACCENT} strokeWidth={2.2} strokeLinecap="round">
      {done ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : (<><circle cx="12" cy="13" r="8" /><path d="M12 13V9M9.5 2.5h5" /></>)}
    </svg>
  );
  const o = fade(sceneTime, start - 0.2, 1e9, 0.2);
  if (dock) {
    const ph = 40;
    const [, sy] = toScreen(0, dock.y);
    const top = Math.max(area.y + 4, sy + (dock.h * px - ph) / 2);
    const right = Math.min(area.x + area.w - 18, toScreen(dock.maxX, 0)[0]);
    return (
      <div style={{ ...pill, position: 'absolute', right: W - right, top, height: ph, boxSizing: 'border-box', borderRadius: 10, fontSize: type.small, padding: '0 16px', display: 'flex', alignItems: 'center', gap: 10, fontVariantNumeric: 'tabular-nums', opacity: o, background: done ? DONE : INK }}>
        <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={done ? '#fff' : ACCENT} strokeWidth={2.2} strokeLinecap="round">
          {done ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : (<><circle cx="12" cy="13" r="8" /><path d="M12 13V9M9.5 2.5h5" /></>)}
        </svg>
        {label} {v.toFixed(1)} s
      </div>
    );
  }
  if (slot)
    // In the side margin: a card with the label over a large number, so it never covers the product.
    return (
      <div style={{ ...pill, position: 'absolute', left: slot.x, top: slot.y, width: slot.w, boxSizing: 'border-box', padding: '14px 18px', opacity: o, background: done ? DONE : INK, fontVariantNumeric: 'tabular-nums' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: type.small, fontWeight: 600, opacity: 0.85 }}>{icon}{label}</div>
        <div style={{ fontSize: 52, fontWeight: 750, marginTop: 4 }}>{v.toFixed(1)} s</div>
      </div>
    );
  return (
    <div style={{ ...pill, position: 'absolute', ...(corner === 'top-right' ? { right: W - (area.x + area.w) + 18 } : { left: area.x + 18 }), top: area.y + CLEAR_TOP + below, fontSize: 32, padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 12, fontVariantNumeric: 'tabular-nums', opacity: o, background: done ? DONE : INK }}>
      {icon}
      {label} {v.toFixed(1)} s
    </div>
  );
};

/** A short label with a leader line to a box on the take. Dark pill, light text: readable on any footage. */
/** Dims the neighbouring tmux pane while the camera is zoomed, so words cut at the view edge never read as output.
 *  split: take x of the pane divider; top: take y where the panes start (the status line above stays bright).
 *  The pane that holds the camera centre stays bright. */
export const PaneDim: React.FC<{ split: number; top?: number }> = ({ split, top = 0 }) => {
  const { cam, toScreen, area } = useTake();
  const a = clamp((cam.s - 1) / (LINE_S - 1), 0, 1);
  if (a <= 0.01) return null;
  const sx = toScreen(split, 0)[0];
  const [x0, x1] = cam.cx < split ? [sx, area.x + area.w] : [area.x, sx];
  const l = Math.max(area.x, x0);
  const r = Math.min(area.x + area.w, x1);
  const t = clamp(toScreen(0, top)[1], area.y, area.y + area.h);
  if (r - l < 1 || area.y + area.h - t < 1) return null;
  return <div style={{ position: 'absolute', left: l, top: t, width: r - l, height: area.y + area.h - t, background: color.bg, opacity: 0.86 * a }} />;
};

/** row: take y of a blank terminal row; the pill then sits inside that row, so it never covers output.
 *  x: take x of the pill centre and of its leader, for a leader that runs down a blank column between text columns. */
export const Callout: React.FC<{ at: number | string; text: string; box?: [number, number, number, number]; side?: 'top' | 'bottom'; hold?: number; row?: number; x?: number }> = ({ at, text, box: boxProp, side, hold = 2.4, row, x }) => {
  const { events, sceneOf: so, sceneTime, toScreen, px, area } = useTake();
  const t = resolveTime(at, events);
  const mark = markOf(at, events);
  const box = boxProp ?? (mark?.kind === 'mark' ? mark.box : undefined);
  const start = so(t);
  if (start === null) return null;
  const end = start + Math.max(1.8, hold);
  const o = fade(sceneTime, start, end, 0.25);
  if (o <= 0) return null;
  const fontSize = 32;
  const pw = text.length * fontSize * 0.54 + 44; // estimated pill width, for keeping it on screen
  const ph = fontSize * 1.25 + 24;
  if (!box) {
    return <div style={{ ...pill, position: 'absolute', left: area.x + area.w / 2 - pw / 2, top: area.y + CLEAR_TOP, fontSize, padding: '12px 22px', opacity: o }}>{text}</div>;
  }
  // Outline only the part of the box the camera shows (a wide line runs off the stage when zoomed).
  const [rx, ry] = toScreen(box[0], box[1]);
  const bx = Math.max(rx, area.x + 8);
  const by = Math.max(ry, area.y + 8);
  const bw = Math.min(rx + box[2] * px, area.x + area.w - 8) - bx;
  const bh = Math.min(ry + box[3] * px, area.y + area.h - 8) - by;
  // The outline stays inside the line's own band. Glyphs fill offsets 6 to 41 of a 43 px row, so the top edge uses the
  // blank top of the row and the bottom edge the blank top of the next row; neither strikes a neighbouring line.
  const oy0 = by + Math.max(1, 2 * px);
  const oy1 = by + bh + Math.max(2, 4 * px);
  const gap = 64;
  let s = side ?? (by - gap - ph > area.y + CLEAR_TOP ? 'top' : 'bottom');
  if (s === 'bottom' && by + bh + gap + ph > SAFE_BOTTOM - 10) s = 'top';
  let py = s === 'top' ? Math.max(area.y + CLEAR_TOP, by - gap - ph) : by + bh + gap;
  let pH = ph;
  let fs = fontSize;
  let pW = pw;
  if (row !== undefined) {
    const rh = 43 * px;
    pH = Math.max(34, Math.min(ph, rh - 3));
    fs = type.small;
    pW = text.length * fs * 0.54 + 36;
    py = toScreen(0, row)[1] + (rh - pH) / 2;
    s = py < by ? 'top' : 'bottom';
  }
  const cx = clamp(x !== undefined ? toScreen(x, 0)[0] : bx + bw / 2, Math.max(20, area.x + 8) + pW / 2, Math.min(W - 20, area.x + area.w - 8) - pW / 2);
  const ly0 = s === 'top' ? py + pH : py;
  const ly1 = s === 'top' ? oy0 : oy1;
  const lead = Math.abs(ly1 - ly0) > 14;
  const lx1 = clamp(cx, bx + 12, bx + bw - 12);
  const grow = interpolate(sceneTime - start, [0, 0.35], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <div style={{ position: 'absolute', left: bx - 6, top: oy0, width: bw + 12, height: oy1 - oy0, boxSizing: 'border-box', borderRadius: 8, border: `3px solid ${ACCENT}`, boxShadow: `0 0 0 2px rgba(255,255,255,0.55), 0 0 24px rgba(${ACCENT_RGB},0.5)` }} />
      {lead && <svg width={W} height={H} style={{ position: 'absolute', left: 0, top: 0 }}>
        <line x1={cx} y1={ly0} x2={cx + (lx1 - cx) * grow} y2={ly0 + (ly1 - ly0) * grow} stroke="#fff" strokeWidth={6} strokeLinecap="round" opacity={0.8} />
        <line x1={cx} y1={ly0} x2={cx + (lx1 - cx) * grow} y2={ly0 + (ly1 - ly0) * grow} stroke={ACCENT} strokeWidth={3} strokeLinecap="round" />
        <circle cx={lx1} cy={ly1} r={6 * grow} fill={ACCENT} stroke="#fff" strokeWidth={2} />
      </svg>}
      {row !== undefined
        ? <div style={{ ...pill, position: 'absolute', left: cx - pW / 2, top: py, width: pW, height: pH, boxSizing: 'border-box', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: fs, padding: '0 18px' }}>{text}</div>
        : <div style={{ ...pill, position: 'absolute', left: cx - pw / 2, top: py, width: pw, boxSizing: 'border-box', textAlign: 'center', fontSize, padding: '12px 22px' }}>{text}</div>}
    </AbsoluteFill>
  );
};

// ---------- architecture picture-in-picture ----------
export type ArchStep = { id: string; label: string; at: number | string };
/**
 * A small diagram in the side margin (over the take's lower-left corner when there is no margin). The step
 * whose time most recently passed lights up; the others dim. Edges default to a chain in step order.
 */
export const ArchPip: React.FC<{ steps: ArchStep[]; edges?: [string, string][]; title?: string; corner?: 'top-left' | 'bottom-left' | 'top-right' | 'bottom-right'; from?: number | string; to?: number | string; compact?: boolean }> = ({ steps, edges, title = 'How it works', corner = 'bottom-right', from, to, compact = false }) => {
  const { takeTime, events, outer, area, sceneTime, sceneOf: so } = useTake();
  const s0 = from === undefined ? -1e9 : (so(resolveTime(from, events)) ?? -1e9);
  const s1 = to === undefined ? 1e9 : (so(resolveTime(to, events)) ?? 1e9);
  const vis = fade(sceneTime, s0, s1, 0.3);
  if (vis <= 0) return null;
  const times = steps.map((s) => resolveTime(s.at, events));
  let active = -1;
  times.forEach((t, i) => {
    if (t <= takeTime && (active < 0 || t >= times[active])) active = i;
  });
  const margin = outer.x;
  const inMargin = margin >= 270;
  const w = inMargin ? Math.min(260, margin - 36) : 300;
  // compact: shorter nodes and gaps, so the inset clears a zoomed box near the bottom of the frame
  const nodeH = compact ? 50 : 58;
  const gapY = compact ? 20 : 34;
  const top = 58; // room for the title
  const h = top + steps.length * nodeH + (steps.length - 1) * gapY + 18;
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  const x = inMargin ? (margin - w) / 2 : right ? area.x + area.w - w - 18 : area.x + 18;
  const y = inMargin ? outer.y + 10 : bottom ? area.y + area.h - h - 18 : area.y + CLEAR_TOP;
  const pos = (i: number) => ({ x: 14, y: top + i * (nodeH + gapY), w: w - 28, h: nodeH });
  const es = edges ?? steps.slice(1).map((s, i) => [steps[i].id, s.id] as [string, string]);
  const idx = (id: string) => steps.findIndex((s) => s.id === id);
  const flow = (sceneTime * 40) % 20;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, opacity: vis, borderRadius: 16, background: INK, boxShadow: '0 12px 32px rgba(0,0,0,0.45), inset 0 0 0 2px rgba(255,255,255,0.12)', fontFamily: FONT, color: color.ink }}>
      <div style={{ position: 'absolute', left: 16, top: 12, fontSize: type.small, fontWeight: 600, color: color.muted }}>{title}</div>
      <svg width={w} height={h} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
        {es.map(([a, b], n) => {
          const i = idx(a);
          const j = idx(b);
          if (i < 0 || j < 0) return null;
          const pa = pos(i);
          const pb = pos(j);
          const live = j === active; // the edge leading into the lit step flows
          const x0 = pa.x + pa.w / 2;
          const y0 = i < j ? pa.y + pa.h : pa.y;
          const y1 = i < j ? pb.y : pb.y + pb.h;
          const adjacent = Math.abs(i - j) === 1;
          const d = adjacent ? `M ${x0} ${y0} L ${x0} ${y1}` : `M ${pa.x + pa.w} ${pa.y + pa.h / 2} C ${w + 6} ${pa.y + pa.h / 2}, ${w + 6} ${pb.y + pb.h / 2}, ${pb.x + pb.w} ${pb.y + pb.h / 2}`;
          return <path key={n} d={d} fill="none" stroke={live ? ACCENT : 'rgba(255,255,255,0.35)'} strokeWidth={live ? 4 : 3} strokeDasharray={live ? '8 12' : undefined} strokeDashoffset={live ? -flow : 0} strokeLinecap="round" />;
        })}
      </svg>
      {steps.map((s, i) => {
        const p = pos(i);
        const on = i === active;
        return (
          <div key={s.id} style={{ position: 'absolute', left: p.x, top: p.y, width: p.w, height: p.h, borderRadius: 12, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: type.small, fontWeight: on ? 700 : 500, background: on ? ACCENT : 'rgba(255,255,255,0.06)', color: on ? color.accentInk : color.ink, border: on ? '2px solid #fff' : '2px solid rgba(255,255,255,0.22)', opacity: on ? 1 : 0.6, boxShadow: on ? `0 0 22px rgba(${ACCENT_RGB},0.7)` : 'none', whiteSpace: 'nowrap' }}>
            {s.label}
          </div>
        );
      })}
    </div>
  );
};

// ---------- the badge in the status line ----------
/**
 * The official QNX logo in the blank right end of the tmux status line (the take's `status-right` mark), drawn on
 * the take so it moves with the camera and never covers the product. Wordmark only, in its own colours.
 */
export const StatusBadge: React.FC = () => {
  const { events, toScreen, px } = useTake();
  const m = events.events.find((e) => e.kind === 'mark' && e.id === 'status-right');
  if (!m || m.kind !== 'mark' || !m.box) return null;
  const [bx, by, bw, bh] = m.box;
  const [x0, y0] = toScreen(bx, by);
  const lh = bh * px * 0.74;
  const lw = (lh * 444) / 154; // the wordmark's box in the logo file (theme.ts brand.qnxLogoBox)
  return (
    <OnTake>
      <div style={{ position: 'absolute', left: x0 + bw * px - lw - bh * px * 0.5, top: y0 + (bh * px - lh) / 2, height: lh, display: 'flex' }}>
        <QnxLogo height={lh} />
      </div>
    </OnTake>
  );
};
