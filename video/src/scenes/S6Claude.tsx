// Scene 6: Claude's suggestion, applied. The recorded reply (suggestion 1: a larger page cache), then the
// result of changing only that: the page-read share and the whole run's sample count, before and after.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, numbers, scene } from '../data';
import { BarChart, Counter, fmt } from '../kit/Charts';
import { Terminal } from '../kit/Terminal';
import { band, color, contentW, fade, font, space, tw, type } from '../kit/theme';
import { cue, sceneFrames } from '../kit/timing';
import { Chip, Rise, SceneTitle } from '../kit/UI';
import { TERM_TITLE } from './layout';

const s = scene('claude');
const total = sceneFrames(s);
const cAsked = cue(s, 'Claude was then asked');
const cFirst = cue(s, 'and its first suggestion');
const cCache = cue(s, 'a larger page cache');
const cChange = cue(s, 'After that single change');
const cReads = cue(s, 'the page reads');
const cVanish = cue(s, 'nearly vanished');
const cWhole = cue(s, 'and the whole run');
const cSixty = cue(s, 'around sixty percent');

export const S6Claude: React.FC = () => {
  const frame = useCurrentFrame();
  const termA = fade(frame, 0, cChange + 4, 14);
  const resA = tw(frame, cChange, 16);
  const ex = numbers.explain;
  const gap = 60;
  const leftW = 880;
  const rightW = contentW - leftW - gap;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, opacity: termA }}>
        <Terminal
          clip={clips.diff}
          width={contentW}
          height={band.contentBottom - band.contentTop}
          title="Claude's reply, replayed from the live call"
          badge="recorded reply"
          timeMap={[
            [0, 0.1],
            [16, 1.6],
            [cAsked + 30, 2.5],
            [cFirst - 24, 3.1],
            [cFirst, 3.69],
          ]}
          camera={[{ at: 0, top: 'ntoflame explain', lead: 0, fontSize: 28 }]}
          highlights={[
            { from: cFirst + 2, to: cChange, match: 'enlarging the SQLite page cache', tone: 'accent', label: 'suggestion 1: a larger page cache', labelPos: 'above' },
          ]}
        />
      </div>

      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 10, width: contentW, opacity: resA }}>
        <SceneTitle kicker="That single change, applied" title="Two whole runs, before and after" size={58} start={cChange} />
        <div style={{ display: 'flex', gap, marginTop: 40 }}>
          <div style={{ width: leftW }}>
            <Rise start={cReads} style={{ fontSize: type.body, color: color.muted, lineHeight: '44px' }}>
              Stacks with the page read <span style={{ fontFamily: font.mono, color: color.ink }}>{ex.function}</span>
            </Rise>
            <div style={{ marginTop: 18 }}>
              <BarChart
                width={leftW}
                labelW={170}
                max={100}
                start={cReads}
                starts={[cReads + 4, cVanish - 6]}
                rowH={140}
                rows={[
                  { label: 'Before', value: ex.before, decimals: 1, suffix: '%', tone: color.wait },
                  { label: 'After', value: ex.after, decimals: 1, suffix: '%', tone: color.pass },
                ]}
              />
            </div>
          </div>
          <div style={{ width: rightW }}>
            <Rise start={cWhole} style={{ fontSize: type.body, color: color.muted, lineHeight: '44px' }}>Samples in the whole run, four pairs</Rise>
            <div style={{ marginTop: 18 }}>
              {ex.pairs.map((p, i) => {
                const a = tw(frame, cWhole + 6 + i * 8, 14);
                const fewer = Math.round((1 - p.after / p.before) * 100);
                return (
                  <div key={i} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', height: 78, borderTop: `2px solid ${color.line}`, paddingTop: 12, opacity: a }}>
                    <span style={{ fontFamily: font.mono, fontSize: type.body, color: color.ink, fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(p.before)} <span style={{ color: color.faint }}>to</span> {fmt(p.after)}
                    </span>
                    <span style={{ fontSize: type.body, fontWeight: 700, color: color.accent, fontVariantNumeric: 'tabular-nums' }}>{fewer}% fewer</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 28, marginTop: 36 }}>
          <Rise start={cSixty} style={{ fontSize: 96, fontWeight: 700, color: color.accent, letterSpacing: -3, lineHeight: '100px' }}>
            <Counter value={60} start={cSixty + 4} dur={24} suffix="%" />
          </Rise>
          <Rise start={cSixty + 6} style={{ fontSize: type.lead, fontWeight: 600, lineHeight: '54px' }}>
            fewer samples in 11 of 13 pairs
          </Rise>
          <Chip start={cSixty + 20} tone={color.muted} style={{ color: color.ink }}>
            the slower runs: the host's disk stalled
          </Chip>
        </div>
      </div>
      <div style={{ display: 'none' }}>{total}</div>
    </AbsoluteFill>
  );
};
