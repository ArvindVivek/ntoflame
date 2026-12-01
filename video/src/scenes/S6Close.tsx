// Scene 6: the numbers again, how it was built, then the end card. Also the thumbnail still.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { built, flames, numbers, product, scene } from '../data';
import { StatCard } from '../kit/Charts';
import { FlameGraph } from '../kit/FlameGraph';
import { band, color, contentW, font, space, tw, type } from '../kit/theme';
import { cue } from '../kit/timing';
import { Backdrop, Chip, QnxLogo, Rise, SceneTitle } from '../kit/UI';

const s = scene('close');
const cEvery = cue(s, 'and every number');

export const S6Close: React.FC = () => {
  const n = numbers;
  const gap = 24;
  const w = (contentW - 3 * gap) / 4;
  const cards = [
    { value: n.accuracy.rows[0].value, decimals: 1, suffix: '%', label: `measured, where the true share is ${n.accuracy.truth}%`, detail: `range ${n.accuracy.rows[0].lo} to ${n.accuracy.rows[0].hi}`, source: 'accuracy/2cpu/' },
    { value: n.replyLabel.percent, decimals: 1, suffix: '%', label: 'of a waiting thread’s samples name its server', detail: n.replyLabel.count, source: 'accuracy/2cpu/' },
    { value: n.sqlite.devb.percent, decimals: 1, suffix: '%', label: 'of SQLite’s samples: waiting on the disk driver', detail: `${n.sqlite.devb.count.toLocaleString('en-US')} of ${n.sqlite.devb.of.toLocaleString('en-US')} samples`, source: 'demo/st1-wall.*' },
    { value: n.sqlite.samplerCpu.percent, decimals: 1, suffix: '%', label: 'of one CPU used by the sampler itself', detail: `at ${n.sampleRate.value} samples a second`, source: 'demo/st1-wall.*' },
  ];
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 6, width: contentW }}>
        <SceneTitle
          kicker={`Open source · ${product.license}`}
          title="Every number is in the repo, under evidence/"
          size={58}
          start={2}
        />
        <div style={{ display: 'flex', gap, marginTop: 34 }}>
          {cards.map((c, i) => (
            <StatCard key={i} {...c} width={w} height={392} start={12 + i * 9} />
          ))}
        </div>
        <Rise start={cEvery} style={{ fontFamily: font.mono, fontSize: type.small, fontWeight: 700, color: color.muted, letterSpacing: 2, marginTop: 32 }}>
          HOW IT WAS BUILT
        </Rise>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginTop: 14 }}>
          {built.map((b, i) => (
            <Chip key={b} start={cEvery + 8 + i * 8} tone={color.muted} style={{ color: color.ink }}>
              {b}
            </Chip>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const DimFlame: React.FC<{ width: number; height: number; opacity: number; rowH: number }> = ({ width, height, opacity, rowH }) => {
  const data = flames.sqliteWall;
  return (
    <div style={{ position: 'absolute', left: 0, bottom: 0, opacity }}>
      <FlameGraph data={data} width={width} height={height} views={[{ at: 0, x0: 0, x1: data.total, d0: 1, rowH }]} fontSize={1} />
    </div>
  );
};

export const Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const a = tw(frame, 0, 18);
  return (
    <AbsoluteFill>
      <DimFlame width={1920} height={1080} opacity={0.13 * a} rowH={60} />
      <div style={{ position: 'absolute', left: space.margin, top: 190, width: contentW, opacity: a }}>
        <div style={{ fontFamily: font.mono, fontSize: 176, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '190px' }}>{product.name}</div>
        <div style={{ fontSize: 50, fontWeight: 600, lineHeight: '64px', marginTop: 10, maxWidth: 1400 }}>{product.tagline}</div>
        <Rise start={14} style={{ fontFamily: font.mono, fontSize: 54, fontWeight: 700, marginTop: 64 }}>
          {product.repo}
        </Rise>
        <div style={{ display: 'flex', gap: 18, marginTop: 44 }}>
          <Chip start={24}>{product.license}</Chip>
          <Chip start={30}>{product.category}</Chip>
          <Chip start={36} tone={color.muted} style={{ color: color.ink }}>
            {product.event}
          </Chip>
        </div>
        <Rise start={44} style={{ display: 'flex', alignItems: 'center', gap: 22, marginTop: 70, fontSize: type.lead, fontWeight: 600, color: color.muted }}>
          <span>built for and measured on</span>
          <QnxLogo height={56} />
          <span style={{ color: color.ink }}>8.0</span>
        </Rise>
      </div>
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
