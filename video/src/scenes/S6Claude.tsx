// Scene 6: Claude's suggestion, applied. The recorded reply (suggestion 1: a larger page cache), then the
// result of changing only that: the page-read share and the whole run's sample count, before and after.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, numbers, scene } from '../data';
import { BarChart, Counter } from '../kit/Charts';
import { Terminal } from '../kit/Terminal';
import { band, color, contentW, fade, space, tw, type } from '../kit/theme';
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
void cAsked;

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
            [0, 2.5],
            [cFirst - 24, 3.1],
            [cFirst, 3.69],
          ]}
          camera={[{ at: 0, top: 'Suggestions from Claude', lead: 1, fontSize: 28 }]}
          highlights={[
            { from: cFirst + 2, to: cChange, match: 'enlarging the SQLite page cache', tone: 'accent', label: 'suggestion 1: a larger page cache', labelPos: 'above' },
          ]}
        />
      </div>

      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 10, width: contentW, opacity: resA }}>
        <SceneTitle title="One change: a larger page cache" size={64} start={cChange} />
        <div style={{ display: 'flex', gap, marginTop: 56 }}>
          <div style={{ width: leftW }}>
            <Rise start={cReads} style={{ fontSize: type.lead, color: color.muted, lineHeight: '56px' }}>Stacks reading pages</Rise>
            <div style={{ marginTop: 22 }}>
              <BarChart
                width={leftW}
                labelW={170}
                max={100}
                start={cReads}
                starts={[cReads + 4, cVanish - 6]}
                rowH={150}
                rows={[
                  { label: 'Before', value: ex.before, decimals: 1, suffix: '%', tone: color.wait },
                  { label: 'After', value: ex.after, decimals: 1, suffix: '%', tone: color.pass },
                ]}
              />
            </div>
          </div>
          <div style={{ width: rightW }}>
            <Rise start={cWhole} style={{ fontSize: type.lead, color: color.muted, lineHeight: '56px' }}>Samples in the whole run</Rise>
            <Rise start={cWhole + 4} style={{ fontSize: 190, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '200px', marginTop: 16 }}>
              <Counter value={ex.fewer.percent} start={cWhole + 6} dur={24} prefix="−" suffix="%" />
            </Rise>
            <Rise start={cSixty + 10} style={{ fontSize: type.lead, fontWeight: 600, lineHeight: '56px', marginTop: 36 }}>
              {ex.fewer.pairs} of {ex.fewer.of} repeats: {ex.fewer.lo} to {ex.fewer.hi}%
            </Rise>
          </div>
        </div>
        <div style={{ marginTop: 44 }}>
          <Chip start={cSixty + 40} tone={color.muted} style={{ color: color.ink }}>
            other {ex.stalled} repeats: the host's disk stalled
          </Chip>
        </div>
      </div>
      <div style={{ display: 'none' }}>{total}</div>
    </AbsoluteFill>
  );
};
