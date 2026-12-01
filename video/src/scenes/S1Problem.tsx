// Scene 1: the problem, opened on a human moment. Typography first, then context, then the title.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { context, flames, product, scene } from '../data';
import { FlameGraph } from '../kit/FlameGraph';
import { SourceLine } from '../kit/Charts';
import { band, color, contentW, fade, font, space, tw, type } from '../kit/theme';
import { cue, sceneFrames } from '../kit/timing';
import { QnxLogo, Rise } from '../kit/UI';

const s = scene('problem');
const total = sceneFrames(s);
const cProcess = cue(s, 'One process');
const cPeople = cue(s, 'people are waiting');
const cWhere = cue(s, 'and all you want');
const cLinux = cue(s, 'On Linux');
const cFlame = cue(s, 'look at a flame graph');
const cQnx = cue(s, 'QNX has good tools');
const cMissed = cue(s, 'but I missed');
const cBuilt = cue(s, 'so I built it', -0.4);

// A schematic flame graph (not data): rows of blocks that grow upward.
const sketch: [number, number, number][] = [
  [0, 0, 100],
  [1, 0, 62], [1, 62, 38],
  [2, 0, 34], [2, 34, 26], [2, 62, 30],
  [3, 0, 20], [3, 34, 18], [3, 62, 12], [3, 76, 14],
  [4, 4, 12], [4, 34, 9], [4, 78, 9],
  [5, 6, 6],
];

const Sketch: React.FC<{ start: number; width: number; rowH: number }> = ({ start, width, rowH }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'relative', width, height: rowH * 6 }}>
      {sketch.map(([d, x, w], i) => {
        const a = tw(frame, start + d * 5, 12);
        const tones = [color.faint, '#d46890', '#dd88a7', '#e8d254', '#ead666', color.wait];
        return <div key={i} style={{ position: 'absolute', left: (x / 100) * width, width: (w / 100) * width - 4, top: (5 - d) * rowH + (1 - a) * 8, height: rowH - 4, borderRadius: 4, background: tones[d], opacity: a }} />;
      })}
    </div>
  );
};

export const S1Problem: React.FC = () => {
  const frame = useCurrentFrame();
  const a1 = 1 - tw(frame, cLinux - 16, 14);
  const a2 = fade(frame, cLinux - 4, cBuilt, 14);
  const a3 = tw(frame, cBuilt, 18);
  const colW = (contentW - 60) / 2;
  const sqlite = flames.sqliteWall;
  return (
    <AbsoluteFill>
      {/* Beat 1: the human moment */}
      <div style={{ position: 'absolute', left: space.margin, top: 170, width: contentW, opacity: a1 }}>
        <Rise start={6} style={{ fontSize: type.title, fontWeight: 700, letterSpacing: -1.5, lineHeight: '84px' }}>A long day at the test bench.</Rise>
        <Rise start={cProcess} style={{ fontSize: type.lead, color: color.muted, marginTop: 44, lineHeight: '62px' }}>
          One process on your QNX target is taking far longer than it should.
        </Rise>
        <Rise start={cPeople} style={{ fontSize: type.lead, color: color.muted, lineHeight: '62px' }}>People are waiting on you.</Rise>
        <Rise start={cWhere} style={{ fontSize: 120, fontWeight: 700, color: color.accent, marginTop: 70, letterSpacing: -3, lineHeight: '132px' }}>
          Where is the time going?
        </Rise>
        {/* one process, contents unknown */}
        <div style={{ display: 'flex', gap: 6, marginTop: 44, height: 64 }}>
          {[22, 9, 17, 6, 14, 11, 21].map((w, i) => {
            const a = tw(frame, cProcess + 12 + i * 4, 14);
            return (
              <div key={i} style={{ flex: w, borderRadius: 6, background: color.panelHi, border: `2px solid ${color.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: font.mono, fontSize: type.body, color: color.faint, opacity: a, boxSizing: 'border-box' }}>
                ?
              </div>
            );
          })}
        </div>
      </div>

      {/* Beat 2: the habit on Linux, and the tools QNX already has */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 24, width: contentW, height: 740, opacity: a2, display: 'flex', gap: 60 }}>
        <div style={{ width: colW }}>
          <Rise start={cLinux} style={{ fontFamily: font.mono, fontSize: type.small, fontWeight: 700, color: color.muted, letterSpacing: 2 }}>ON LINUX</Rise>
          <Rise start={cLinux + 6} style={{ fontSize: 56, fontWeight: 700, marginTop: 14, lineHeight: '68px', letterSpacing: -1 }}>
            Run <span style={{ fontFamily: font.mono, color: color.accent }}>perf</span>, look at a flame graph.
          </Rise>
          <Rise start={cLinux + 18} style={{ fontSize: type.body, color: color.muted, marginTop: 14, lineHeight: '46px' }}>A habit. One command in a terminal.</Rise>
          <div style={{ marginTop: 54 }}>
            <Sketch start={cFlame} width={colW - 40} rowH={50} />
          </div>
        </div>
        <div style={{ width: colW }}>
          <Rise start={cQnx} style={{ display: 'flex', alignItems: 'center', gap: 16, fontFamily: font.mono, fontSize: type.small, fontWeight: 700, color: color.muted, letterSpacing: 2 }}>
            <span>ON</span>
            <QnxLogo height={26} />
          </Rise>
          <Rise start={cQnx + 6} style={{ fontSize: 56, fontWeight: 700, marginTop: 14, lineHeight: '68px', letterSpacing: -1 }}>Good tools of its own.</Rise>
          <div style={{ marginTop: 30 }}>
            {context.tools.map((t, i) => (
              <Rise key={t.name} start={cQnx + 22 + i * 12} style={{ padding: '16px 0', borderTop: `2px solid ${color.line}` }}>
                <div style={{ fontFamily: font.mono, fontSize: type.body, fontWeight: 700, lineHeight: '44px' }}>{t.name}</div>
                <div style={{ fontSize: type.small, color: color.muted, lineHeight: '40px' }}>{t.what}</div>
              </Rise>
            ))}
            <Rise start={cMissed} style={{ padding: '18px 24px', marginTop: 8, border: `3px dashed ${color.accent}`, borderRadius: 12 }}>
              <div style={{ fontFamily: font.mono, fontSize: type.body, fontWeight: 700, color: color.accent, lineHeight: '44px' }}>the missing habit</div>
              <div style={{ fontSize: type.small, color: color.ink, lineHeight: '40px' }}>{context.gap}</div>
            </Rise>
          </div>
          <SourceLine start={cQnx + 30} style={{ marginTop: 18 }}>
            source: {context.source}
          </SourceLine>
        </div>
      </div>

      {/* Beat 3: the title, over the real flame graph */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, width: contentW, height: band.contentBottom - band.contentTop, opacity: a3 * 0.16 }}>
        <FlameGraph data={sqlite} width={contentW} height={band.contentBottom - band.contentTop} views={[{ at: 0, x0: 0, x1: sqlite.total, d0: 0, rowH: 41 }]} reveal={{ start: cBuilt, perDepth: 3 }} fontSize={1} />
      </div>
      <div style={{ position: 'absolute', left: space.margin, top: 330, width: contentW, opacity: a3, transform: `translateY(${(1 - a3) * 20}px)` }}>
        <div style={{ fontFamily: font.mono, fontSize: 168, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '180px' }}>{product.name}</div>
        <div style={{ fontSize: 50, fontWeight: 600, marginTop: 18, lineHeight: '64px', maxWidth: 1300 }}>{product.tagline}</div>
      </div>
      <div style={{ display: 'none' }}>{total}</div>
    </AbsoluteFill>
  );
};
