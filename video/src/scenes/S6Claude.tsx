// Scene 6: Claude's suggestion, applied. The recorded reply (suggestion 1: a larger page cache), then the
// result of changing only that: the page-read share and the whole run's sample count, before and after.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, numbers, scene } from '../data';
import { BarChart, Counter } from '../kit/Charts';
import { clipBlock, Terminal } from '../kit/Terminal';
import { band, color, contentW, fade, font, space, tw, type } from '../kit/theme';
import { cue, sceneFrames } from '../kit/timing';
import { Chip, Rise, SceneTitle } from '../kit/UI';
import { TERM_TITLE } from './layout';
import { TargetChip } from './TargetChip';

const s = scene('claude');
const total = sceneFrames(s);
const cAsked = cue(s, 'Claude was then asked');
const cFirst = cue(s, 'and its first suggestion');
const cCache = cue(s, 'a larger page cache');
const cChange = cue(s, 'After that single change');
const cReads = cue(s, 'page reads');
const cOver = cue(s, 'over sixty percent');
const cVanish = cue(s, 'nearly vanished');
const cWhole = cue(s, 'and the whole run');
const cSixty = cue(s, 'around sixty percent');

// The recorded reply is long; the video shows the two lines the narration refers to (the rest is in the evidence folder).
const replyRows = [clipBlock(clips.diff, '1. [REPLY: waiting on devb-eide]')[0], ...clipBlock(clips.diff, 'Try (Claude, not checked)')];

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
          height={320}
          title="Claude's reply, replayed from the live call"
          badge="recorded reply"
          rowMap={replyRows}
          timeMap={[[0, 2.5], [cFirst, 3.69]]}
          camera={[{ at: 0, top: 0, fontSize: 34 }]}
          highlights={[
            { from: cFirst + 2, to: cChange, match: 'the SQLite page cache', tone: 'accent', labelPos: 'none' },
          ]}
        />
      </div>
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 366, width: contentW, opacity: termA }}>
        <div style={{ opacity: 1 - tw(frame, cFirst - 8, 12) }}>
          <Rise start={-6} style={{ fontSize: 84, fontWeight: 700, letterSpacing: -2, lineHeight: '100px' }}>
            Claude reads the profile<br />
            <span style={{ color: color.accent }}>and suggests a change.</span>
          </Rise>
        </div>
        <div style={{ position: 'absolute', left: 0, top: 0, opacity: tw(frame, cFirst - 8, 12) }}>
          <Rise start={cFirst - 8} style={{ fontFamily: font.mono, fontSize: type.small, fontWeight: 700, color: color.muted, letterSpacing: 2 }}>SUGGESTION 1</Rise>
          <Rise start={cFirst - 4} style={{ fontSize: 110, fontWeight: 700, letterSpacing: -3, lineHeight: '124px', color: color.accent, marginTop: 8 }}>a larger page cache</Rise>
        </div>
      </div>
      <TargetChip from={0} to={cChange + 4} />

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
                starts={[cOver - 38, cVanish - 36]}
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
            <Rise start={cSixty - 30} style={{ fontSize: 190, fontWeight: 700, color: color.accent, letterSpacing: -6, lineHeight: '200px', marginTop: 16 }}>
              <Counter value={ex.fewer.percent} start={cSixty - 28} dur={24} prefix="−" suffix="%" />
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
