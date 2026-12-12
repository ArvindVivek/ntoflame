// The three graphic paragraphs (docs/15 of the planning repo, 1.4 b to d; a, "Where it fits", became a
// sentence of P3, see video/take/README.md), the disclosure chip and the
// thumbnail. Each graphic is one idea; numbers from the take come from its marks, numbers from evidence/
// come from data.ts.
import React from 'react';
import { AbsoluteFill, Freeze, interpolate, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { flames, numbers, product, scene } from '../data';
import { ArchDiagram } from '../kit/ArchDiagram';
import { BarChart, Counter, StatCard } from '../kit/Charts';
import { DEMO } from '../kit/demo';
import { resolveTime } from '../kit/edl';
import { FlameGraph } from '../kit/FlameGraph';
import { clamp, color, easeInOut, fade, font, FPS, space, tw, type } from '../kit/theme';
import { cue } from '../kit/timing';
import { Backdrop, Chip, QnxLogo, Rise } from '../kit/UI';

// ---------- shared ----------
/** "QNX 8.0 in a QEMU/KVM virtual machine, not device hardware", on screen wherever measured numbers are. */
export const Disclosure: React.FC<{ start?: number; style?: React.CSSProperties }> = ({ start = 0, style }) => (
  <Chip start={start} tone={color.muted} style={{ color: color.ink, background: `${color.bg}e6`, ...style }}>
    {product.disclosure}
  </Chip>
);

/** One frame of the take, frozen: take seconds or a mark (plus an offset). */
const TakeStill: React.FC<{ at: number | string; offset?: number }> = ({ at, offset = 0 }) => {
  const ev = DEMO.events;
  if (!ev) return <div style={{ width: '100%', height: '100%', background: color.panel }} />;
  const t = resolveTime(at, ev) + offset;
  return (
    <Freeze frame={0}>
      <OffthreadVideo src={staticFile(`footage/${ev.take}`)} trimBefore={Math.max(0, Math.round(t * FPS))} muted style={{ width: '100%', height: '100%', display: 'block' }} />
    </Freeze>
  );
};
const markValue = (id: string): string => {
  const m = DEMO.events?.events.find((e) => e.kind === 'mark' && e.id === id);
  return m?.kind === 'mark' ? (m.value ?? '') : '';
};
const num = (v: string) => Number(v.replace(/[^0-9.]/g, '')) || 0;
// ---------- b. Why QNX can say who (P5) ----------
const sWhy = scene('why-qnx');
const cFile = cue(sWhy, 'A file read');
const cKernel = cue(sWhy, 'so the kernel records');
const cRegs = cue(sWhy, 'Registers read while');
const cPause = cue(sWhy, 'so the agent pauses');

export const WhyQnx: React.FC = () => {
  const frame = useCurrentFrame();
  const diag = 1 - tw(frame, cRegs - 10, 12);
  const bars = tw(frame, cRegs - 2, 14);
  const r = numbers.staleRead.rows;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 180, top: 200, opacity: diag }}>
        <ArchDiagram
          width={1560}
          height={520}
          nodes={[
            { id: 'thread', x: 0, y: 30, w: 420, h: 110, title: 'speedtest1', mono: true, at: 2 },
            { id: 'devb', x: 1140, y: 30, w: 420, h: 110, title: 'devb-eide', mono: true, tone: 'wait', at: cFile },
            { id: 'kernel', x: 560, y: 230, w: 440, h: 120, title: 'kernel', sub: 'waiting on devb-eide', at: cKernel },
            { id: 'agent', x: 560, y: 420, w: 440, h: 100, title: 'ntoflame agent', tone: 'accent', at: cKernel + 12 },
          ]}
          edges={[
            { from: 'thread', to: 'devb', at: cFile + 6, label: 'MsgSend', tone: 'accent', packets: { from: cFile + 14, to: cRegs } },
            { from: 'kernel', to: 'agent', at: cKernel + 18, label: '/proc', dashed: true },
          ]}
        />
      </div>
      <div style={{ position: 'absolute', left: 180, top: 300, opacity: bars }}>
        <div style={{ fontSize: type.lead, fontWeight: 700, marginBottom: 30 }}>Correct register reads</div>
        <BarChart
          rows={[
            { label: 'Read while running', value: r[0].percent, decimals: 1, suffix: '%', tone: color.fail },
            { label: 'Paused until stopped', value: r[2].percent, decimals: 1, suffix: '%', tone: color.pass },
          ]}
          max={100}
          width={1560}
          labelW={470}
          start={cRegs}
          starts={[cRegs, cPause]}
          rowH={130}
        />
      </div>
    </AbsoluteFill>
  );
};

// ---------- c. Before and after (P8) ----------
const sBA = scene('before-after');
const cSecond = cue(sBA, 'The second run');
const PANEL = { w: 800, y: 200 };

export const BeforeAfter: React.FC = () => {
  const frame = useCurrentFrame();
  const ev = DEMO.events;
  const ph = ev ? (PANEL.w * ev.height) / ev.width : 450;
  const lx = 140;
  const rx = 1920 - 140 - PANEL.w;
  // The divider sweeps left to right; the after picture is revealed behind it.
  const sweep = tw(frame, 8, 40, easeInOut);
  const dx = interpolate(sweep, [0, 1], [lx, rx + PANEL.w]);
  const reveal = clamp((dx - rx) / PANEL.w, 0, 1);
  const n0 = num(markValue('rec-done'));
  const n1 = num(markValue('rec2-done'));
  const label = (t: string, x: number, a: number, tone: string) => <div style={{ position: 'absolute', left: x, top: 128, fontSize: type.lead, fontWeight: 700, color: tone, opacity: a }}>{t}</div>;
  const count = (v: number, x: number, start: number, tone: string) => (
    <div style={{ position: 'absolute', left: x, top: PANEL.y + ph + 40, width: PANEL.w, opacity: tw(frame, start, 12), display: 'flex', alignItems: 'baseline', gap: 18 }}>
      <span style={{ fontSize: 96, fontWeight: 750, color: tone, letterSpacing: -2 }}>
        <Counter value={v} start={start} dur={24} />
      </span>
      <span style={{ fontSize: type.lead, color: color.muted, fontWeight: 600 }}>samples</span>
    </div>
  );
  return (
    <AbsoluteFill>
      {label('Before', lx, tw(frame, 0, 12), color.ink)}
      <div style={{ position: 'absolute', left: lx, top: PANEL.y, width: PANEL.w, height: ph, borderRadius: 10, overflow: 'hidden', border: `2px solid ${color.line}` }}>
        <TakeStill at="svg-open" offset={0.3} />
      </div>
      {count(n0, lx, 6, color.ink)}
      {label('After', rx, reveal, color.accent)}
      <div style={{ position: 'absolute', left: rx, top: PANEL.y, width: PANEL.w, height: ph, borderRadius: 10, overflow: 'hidden', border: `2px solid ${color.accent}`, clipPath: `inset(0 ${(1 - reveal) * 100}% 0 0)` }}>
        <TakeStill at="svg2-open" offset={0.3} />
      </div>
      {count(n1, rx, Math.max(cSecond, 48), color.accent)}
      <div style={{ position: 'absolute', left: dx - 3, top: PANEL.y - 20, width: 6, height: ph + 40, borderRadius: 3, background: color.accent, opacity: fade(frame, 6, 52, 6), boxShadow: `0 0 24px ${color.accent}` }} />
    </AbsoluteFill>
  );
};

// ---------- d. Close (P10): the measured numbers, then the end card ----------
const sClose = scene('close');
/** Frame (scene-relative) where the numbers give way to the end card; Video.tsx hides the header there. */
export const closeCardAt = cue(sClose, 'ntoflame is open source', -0.3);

const DimFlame: React.FC<{ opacity: number }> = ({ opacity }) => {
  const data = flames.sqliteWall;
  return (
    <div style={{ position: 'absolute', left: 0, bottom: 0, opacity }}>
      <FlameGraph data={data} width={1920} height={1080} views={[{ at: 0, x0: 0, x1: data.total, d0: 1, rowH: 60 }]} fontSize={1} />
    </div>
  );
};

export const Close: React.FC = () => {
  const frame = useCurrentFrame();
  const n = numbers;
  const statsA = fade(frame, -20, closeCardAt + 2, 10);
  const card = tw(frame, closeCardAt, 18);
  const w = 520;
  const gap = 40;
  const cards = [
    { value: n.accuracy.rows[0].value, decimals: 1, suffix: '%', label: 'for a true 70%' },
    { value: n.replyLabel.percent, decimals: 1, suffix: '%', label: 'of waits labelled' },
    { value: Math.round(n.explain.before.mean), decimals: 0, suffix: '%', label: `of samples in page reads, then under ${Math.ceil(n.explain.after.hi)}% after one change` },
  ];
  return (
    <AbsoluteFill>
      {statsA > 0 ? (
        <div style={{ position: 'absolute', left: 0, right: 0, top: 150, opacity: statsA, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Rise start={2} style={{ fontSize: type.lead, fontWeight: 700, color: color.muted }}>
            Shares of samples, not timings
          </Rise>
          <div style={{ display: 'flex', gap, marginTop: 44, alignItems: 'flex-end' }}>
            {cards.map((c, i) => (
              // The three build upward, one after another.
              <div key={i} style={{ transform: `translateY(${(1 - tw(frame, 10 + i * 14, 18)) * 60}px)` }}>
                <StatCard {...c} width={w} height={250} start={10 + i * 14} />
              </div>
            ))}
          </div>
          <Disclosure start={20} style={{ marginTop: 56 }} />
        </div>
      ) : null}
      {card > 0 ? (
        <AbsoluteFill style={{ background: color.bg, opacity: card }}>
          <DimFlame opacity={0.13} />
          <div style={{ position: 'absolute', left: space.margin, top: 210, right: space.margin }}>
            <div style={{ fontFamily: font.mono, fontSize: 176, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '190px' }}>{product.name}</div>
            <Rise start={closeCardAt + 10} style={{ fontFamily: font.mono, fontSize: 58, fontWeight: 700, marginTop: 40 }}>
              {product.repo}
            </Rise>
            <div style={{ display: 'flex', gap: 18, marginTop: 40 }}>
              <Chip start={closeCardAt + 18}>{product.license}</Chip>
              <Chip start={closeCardAt + 24}>{product.category}</Chip>
            </div>
            <Rise start={closeCardAt + 32} style={{ display: 'flex', alignItems: 'center', gap: 22, marginTop: 56, fontSize: type.lead, fontWeight: 600, color: color.muted }}>
              <QnxLogo height={60} />
              <span style={{ color: color.ink }}>8.0</span>
            </Rise>
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

/** 1280x720 still for the submission page. */
export const Thumbnail: React.FC = () => {
  const data = flames.sqliteWall;
  const sync = data.frames.find((f) => f.n === 'unixSync')!;
  return (
    <Backdrop>
      <div style={{ position: 'absolute', left: 0, bottom: 0, opacity: 0.95 }}>
        <FlameGraph data={data} width={1280} height={300} views={[{ at: 0, x0: sync.x - 40, x1: sync.x + sync.w + 404, d0: 8, rowH: 50 }]} fontSize={26} />
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 300, height: 90, background: `linear-gradient(${color.bg}, ${color.bg}00)` }} />
      <div style={{ position: 'absolute', left: 60, top: 44, right: 60 }}>
        <div style={{ fontFamily: font.mono, fontSize: 156, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '164px' }}>{product.name}</div>
        <div style={{ fontSize: 58, fontWeight: 700, lineHeight: '70px', letterSpacing: -1.5, marginTop: 4 }}>Flame graphs for</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 22, fontSize: 58, fontWeight: 700, lineHeight: '84px', letterSpacing: -1.5 }}>
          <QnxLogo height={58} />
          <span>8.0, in one command.</span>
        </div>
      </div>
    </Backdrop>
  );
};
