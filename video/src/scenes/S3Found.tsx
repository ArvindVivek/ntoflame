// Scene 3: the real result. The same flame graph: thread states, the waits, a zoom to one wait
// leaf under fsync, then every devb-eide leaf at once with the measured share.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { flames, numbers, scene } from '../data';
import { Counter, fmt, StackedBar } from '../kit/Charts';
import { FlameGraph, viewOf } from '../kit/FlameGraph';
import { band, color, fade, font, space, tw, type } from '../kit/theme';
import { cue, sceneFrames } from '../kit/timing';
import { FLAME, fullView } from './layout';

const s = scene('found');
const total = sceneFrames(s);
const cCpu = cue(s, 'SQLite running on the processor');
const cForty = cue(s, 'about forty percent');
const cReply = cue(s, 'blocked in a message send');
const cThird = cue(s, 'about a third');
const cLabels = cue(s, 'ntoflame labels each wait');
const c17 = cue(s, 'and for about a quarter', -0.5);
const cQuarter = cue(s, 'about a quarter');

const data = flames.sqliteWall;
const sync = data.frames.find((f) => f.n === 'unixSync');
if (!sync) throw new Error('flame graph has no unixSync frame');
const leaf = (f: { n: string; x: number }) => f.n === '[REPLY: waiting on devb-eide]' && f.x === sync.x;
const pal = data.palette;

export const S3Found: React.FC = () => {
  const frame = useCurrentFrame();
  const statesA = fade(frame, cCpu - 12, cLabels + 4, 14);
  const cardA = tw(frame, cQuarter - 30, 16);
  const st = numbers.sqlite;
  const panelX = 330;
  const panelW = 1920 - space.margin - panelX;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: FLAME.x, top: FLAME.top }}>
        <FlameGraph
          data={data}
          width={FLAME.width}
          height={FLAME.height}
          views={[fullView(0), { ...viewOf(sync, cLabels, 100, 0.05, 2), ease: 36 }, fullView(c17, 32)]}
          focus={[
            { from: cReply, to: cLabels + 10, pick: (f) => f.n.startsWith('[REPLY') },
            { from: cLabels + 40, to: c17, pick: leaf },
            { from: c17 + 16, to: total + 30, pick: (f) => f.n.includes('devb-eide') },
          ]}
          notes={[{ from: cLabels + 40, to: c17 - 4, pick: leaf, text: 'waiting on devb-eide', sub: 'the disk driver' }]}
        />
      </div>

      {/* What the threads were doing */}
      <div style={{ position: 'absolute', left: panelX, top: band.contentTop + 4, width: panelW, opacity: statesA }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
          <span style={{ fontSize: type.body, fontWeight: 700 }}>What the thread was doing</span>
        </div>
        <StackedBar
          width={panelW}
          start={cCpu - 8}
          height={44}
          segments={[
            { label: 'RUNNING: on the CPU', value: st.states[0].value, tone: pal.w30 },
            { label: 'REPLY: waiting on a reply', value: st.states[1].value, tone: pal['wait-bg'], hatch: true },
            { label: 'READY: waiting for CPU', value: st.states[2].value, tone: color.faint },
            { label: 'MUTEX', value: st.states[3].value, tone: color.line },
          ]}
          labelStarts={[cForty - 24, cThird - 24, cThird - 4, cThird]}
          emphasis={[
            { index: 0, from: cCpu + 6, to: cReply },
            { index: 1, from: cReply, to: cLabels + 20 },
          ]}
        />
      </div>

      {/* The measured share on the disk driver */}
      <div style={{ position: 'absolute', right: space.margin, top: band.contentTop + 4, opacity: cardA, transform: `translateY(${(1 - cardA) * 14}px)`, display: 'flex', alignItems: 'center', gap: 34, padding: '18px 34px', background: color.panel, border: `2px solid ${color.line}`, borderRadius: space.radius }}>
        <div style={{ fontSize: 124, fontWeight: 700, color: color.accent, letterSpacing: -3, lineHeight: '130px' }}>
          <Counter value={st.devb.percent} decimals={1} suffix="%" start={cQuarter - 26} dur={22} />
        </div>
        <div>
          <div style={{ fontSize: type.lead, fontWeight: 700, lineHeight: '54px' }}>
            waiting on <span style={{ fontFamily: font.mono }}>devb-eide</span>
          </div>
          <div style={{ fontSize: type.body, color: color.muted, lineHeight: '46px' }}>
            the disk driver · {fmt(st.devb.count)} of {fmt(st.devb.of)}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
