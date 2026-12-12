// The seven take paragraphs (docs/15 of the planning repo, 1.3). Each plays its stretch of footage/take.mp4
// (footage/EDL.json) on the stage; the camera goes to mark boxes, callouts name what the box shows, and every
// number in a callout is a value read from the screen when the take was recorded (take.events.json).
import React from 'react';
import { interpolate } from 'remotion';
import { ArchPip, Callout, Camera, ClickRipple, Cursor, DEMO, DemoTake, LatencyTimer, PaneDim, SpeedBadge, STAGE, StatusBadge, useTake } from '../kit/demo';
import type { StatusDock, Zoom } from '../kit/demo';
import { resolveTime } from '../kit/edl';
import { color } from '../kit/theme';
import { Disclosure } from './Graphics';

type Box = [number, number, number, number];
const ev = DEMO.events;
const T = (id: string) => (ev ? resolveTime(id, ev) : 0);
const value = (id: string) => {
  const m = ev?.events.find((e) => e.kind === 'mark' && e.id === id);
  return m?.kind === 'mark' ? (m.value ?? '') : '';
};
/** The first typed key after a mark: the moment a command starts being typed, and the box of its line. */
const typedAfter = (id: string): { t: number; box: Box } => {
  const t0 = T(id);
  const k = ev?.events.find((e) => e.kind === 'key' && e.t > t0);
  return k?.kind === 'key' ? { t: k.t, box: [k.x, k.y, k.w, k.h] } : { t: t0, box: [0, 0, 1, 1] };
};
const typedZoom = (id: string, hold = 2.5): Zoom => {
  const k = typedAfter(id);
  return { at: k.t, box: k.box, hold };
};

// Take geometry measured on footage/take.mp4: the tmux pane divider is the column at x 2133 to 2135; the status
// line is the first 43 px row at y 24, blank between the session name and the guest name (x 2080 on).
const SPLIT = 2134;
// Column 0 of each pane: the left pane's text starts at x 24 (the xterm border), the right pane's at 2145.
const COLS = [0, SPLIT];
const STATUS: StatusDock = { y: 24, h: 43, maxX: 2050 };
/** A zoom box that runs from the status line down to the bottom of a mark, so the status line stays in view. */
const withStatus = (id: string): Box => {
  const m = ev?.events.find((e) => e.kind === 'mark' && e.id === id);
  const b = m?.kind === 'mark' && m.box ? m.box : [0, 24, 1, 1];
  return [b[0], STATUS.y, b[2], b[1] + b[3] - STATUS.y];
};

/** The disclosure chip inside the stage, near its bottom edge (above the subtitle band), for the first seconds. */
const StageDisclosure: React.FC<{ from: number; to: number }> = ({ from, to }) => {
  const { sceneTime } = useTake();
  const o = interpolate(sceneTime, [from, from + 0.3, to - 0.3, to], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  if (o <= 0) return null;
  return (
    <div style={{ position: 'absolute', left: 0, width: 1920, top: STAGE.y + STAGE.h - 90, display: 'flex', justifyContent: 'center', opacity: o }}>
      <Disclosure />
    </div>
  );
};

/** An orange band that sweeps once across a mark's box (the "one change" moment). */
const Sweep: React.FC<{ mark: string; dur?: number }> = ({ mark, dur = 0.7 }) => {
  const { events, toScreen, px, sceneOf, sceneTime } = useTake();
  const m = events.events.find((e) => e.kind === 'mark' && e.id === mark);
  if (m?.kind !== 'mark' || !m.box) return null;
  const s0 = Math.max(0, sceneOf(m.t) ?? 0);
  const p = (sceneTime - s0) / dur;
  if (p < 0 || p > 1.4) return null;
  const [x, y] = toScreen(m.box[0], m.box[1]);
  const w = m.box[2] * px;
  const h = m.box[3] * px;
  const o = interpolate(p, [0, 0.15, 1, 1.4], [0, 1, 1, 0]);
  const pos = Math.min(1, p) * 130 - 30;
  return (
    <div style={{ position: 'absolute', left: x - 4, top: y - 4, width: w + 8, height: h + 8, borderRadius: 8, opacity: o, mixBlendMode: 'screen', background: `linear-gradient(90deg, transparent ${pos - 25}%, ${color.accent}cc ${pos}%, transparent ${pos + 25}%)` }} />
  );
};

// ---------- P1: one instant at a time ----------
export const Instant: React.FC = () => (
  <DemoTake scene="instant">
    <Camera cols={COLS} zooms={[{ at: 'uname', hold: 2.5 }, typedZoom('uname', 2.5), { at: 'pidin-live', scale: 2.2, hold: 3.2 }]} />
    <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
    <StatusBadge />
    <StageDisclosure from={0} to={4.6} />
    <Callout at="pidin-live" text="one instant at a time" hold={3.2} row={153} />
  </DemoTake>
);

// ---------- P2: one command records the whole run ----------
export const Record: React.FC = () => {
  const k = typedAfter('pidin-hold');
  const r0 = T('rec-start');
  return (
    <DemoTake scene="record">
      <Camera cols={COLS} zooms={[{ at: k.t, box: k.box, hold: 2.5 }, { at: 'rec-done', hold: 3 }]} />
      <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
      <StatusBadge />
      <SpeedBadge />
      <Callout at={k.t + 0.9} box={k.box} text="the whole run, one command" hold={2.4} row={k.box[1] + 43} />
      <ArchPip
        title="How it records"
        corner="bottom-right"
        compact
        from="rec-start"
        to="rec-read"
        steps={[
          { id: 'host', label: 'ntoflame on the host', at: 'rec-start' },
          { id: 'agent', label: 'agent on QNX', at: r0 + 1.5 },
          { id: 'proc', label: 'samples via /proc', at: r0 + 4 },
          { id: 'back', label: 'recording to host', at: 'rec-done' },
        ]}
      />
      <Callout at="rec-done" text={`${value('rec-done')} samples, 499 a second`} hold={3} row={583} />
    </DemoTake>
  );
};

// ---------- P3: the report; the dive starts on its disk-wait line ----------
export const Report: React.FC = () => (
  <DemoTake scene="report">
    <Camera cols={COLS} openOn="rec-done" openHold={0.6} zooms={[typedZoom('rec-read', 2.2), typedZoom('svg', 2.2), { at: 'wait-first', hold: 5 }]} diveOut="wait-first" />
    <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
    <StatusBadge />
    <Callout at="wait-first" text="blocked on the disk driver" hold={4.4} row={970} x={507} />
  </DemoTake>
);

// ---------- P4: the flame graph in the browser ----------
export const Graph: React.FC = () => (
  <DemoTake scene="graph">
    <Camera diveIn="leaf-hover" zooms={[{ at: 'leaf-hover', hold: 3 }, { at: 'search', scale: 1.15, hold: 3 }, { at: 'zoom-getpage', hold: 2.5 }]} />
    <Cursor />
    <ClickRipple typing={false} />
    <Callout at="leaf-hover" text="waiting on devb-eide" hold={3} />
    <Callout at="search" text="the disk waits" hold={3} />
    <Callout at="zoom-getpage" text="page reads" hold={2.5} />
  </DemoTake>
);

// ---------- P6: a live model call proposes one change ----------
export const Explain: React.FC = () => (
  <DemoTake scene="explain">
    <Camera cols={COLS} zooms={[typedZoom('svg-close', 2.5), { at: 'sug-head', hold: 2.6 }, { at: 'sug-try+2.6', box: withStatus('sug-try'), hold: 3 }, typedZoom('ai-hold', 5)]} />
    <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
    <StatusBadge />
    <SpeedBadge />
    <LatencyTimer from="ai-start" to="ai-done" label="Live model call" dock={STATUS} />
    <Callout at="sug-head" text="share checked against report" hold={2.6} row={325} />
    <Callout at="sug-try+2.6" text="one change proposed" hold={2.8} row={712} />
  </DemoTake>
);

// ---------- P7: the change, recorded again, and the diff ----------
export const Change: React.FC = () => {
  const [before, after] = value('getpage-row').split(/\s+/);
  return (
    <DemoTake scene="change">
      <Camera cols={COLS} openOn="fix-start" openHold={2.6} zooms={[{ at: 'rec2-done', hold: 2.5 }, { at: 'counts', hold: 2.5 }, { at: 'getpage-row', hold: 3.9 }]} />
      <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
      <StatusBadge />
      <SpeedBadge />
      <Sweep mark="fix-start" />
      <Callout at="fix-start" text="one change" hold={2.4} row={712} />
      <Callout at="getpage-row" text={`${before} to ${after}`} hold={3.8} row={1314} x={1100} />
    </DemoTake>
  );
};

// ---------- P9: a planted program with a known answer ----------
export const Known: React.FC = () => {
  const share = value('spin-report').split(/\s+/)[0] ?? '';
  return (
    <DemoTake scene="known">
      <Camera cols={COLS} zooms={[{ at: 'spin-rec-done', hold: 2.5 }, { at: 'spin-report', hold: 3 }, { at: 'truth', hold: 3 }]} />
      <PaneDim split={SPLIT} top={STATUS.y + STATUS.h} />
      <StatusBadge />
      <SpeedBadge />
      <Callout at="spin-report" text={`ntoflame: ${share}`} hold={3} row={712} x={526} />
      <Callout at="truth" text="the program's own clock" hold={3} row={1572} />
    </DemoTake>
  );
};
