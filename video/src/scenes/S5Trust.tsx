// Scene 5: the measured numbers. A program with a known answer, the live run, the graded result
// with its range, and the plain statement of where all of it ran.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, flames, numbers, scene } from '../data';
import { RangeChart, SourceLine } from '../kit/Charts';
import { FlameGraph } from '../kit/FlameGraph';
import { Terminal } from '../kit/Terminal';
import { band, color, contentW, fade, font, space, tw, type } from '../kit/theme';
import { cue } from '../kit/timing';
import { QnxLogo, Rise } from '../kit/UI';
import { TERM_TITLE } from './layout';

const s = scene('trust');
const cCheck = cue(s, 'I check it');
const cThis = cue(s, 'This one spends');
const cMeas = cue(s, 'and ntoflame measured');
const cUpfront = cue(s, 'I should be upfront');
const cVm = cue(s, 'virtual machine');
const cShares = cue(s, 'so these are shares');

const Nest: React.FC<{ start: number; label: string; children?: React.ReactNode; accent?: boolean; pad?: number }> = ({ start, label, children, accent, pad = 26 }) => {
  const frame = useCurrentFrame();
  const a = tw(frame, start, 16);
  return (
    <div style={{ border: `2px solid ${accent ? color.accent : color.line}`, borderRadius: space.radius, padding: `14px ${pad}px ${pad}px`, opacity: a, background: accent ? color.panel : 'transparent' }}>
      <div style={{ fontSize: type.small, fontWeight: 600, color: accent ? color.accent : color.muted, lineHeight: '44px', marginBottom: 8 }}>{label}</div>
      {children}
    </div>
  );
};

export const S5Trust: React.FC = () => {
  const frame = useCurrentFrame();
  const qA = fade(frame, 0, cCheck - 2, 12);
  const termA = fade(frame, cCheck, cMeas - 2, 14);
  const resA = fade(frame, cMeas, cUpfront - 2, 14);
  const envA = tw(frame, cUpfront, 16);
  const acc = numbers.accuracy;
  const env = numbers.environment;
  const spin = flames.spinCpu;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: space.margin, top: 360, opacity: qA }}>
        <Rise start={2} style={{ fontSize: 150, fontWeight: 700, letterSpacing: -4, lineHeight: '160px' }}>
          Can you <span style={{ color: color.accent }}>trust</span> it?
        </Rise>
      </div>

      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, opacity: termA }}>
        <Terminal
          clip={clips.accuracy}
          width={contentW}
          height={band.contentBottom - band.contentTop}
          title={TERM_TITLE}
          badge="live re-run: values vary a little run to run"
          timeMap={[
            [cCheck, 0.1],
            [cCheck + 26, 1.65],
            [cCheck + 50, 4.7],
            [cCheck + 54, 4.85],
            [cCheck + 80, 5.0],
            [cCheck + 86, 16.4],
            [cThis - 34, 17.5],
            [cThis - 28, 17.62],
            [cThis - 6, 18.5],
            [cThis + 60, 19.6],
            [cThis + 66, 19.75],
            [cThis + 84, 21.25],
            [cThis + 108, 23.15],
          ]}
          camera={[
            { at: 0, top: 0, fontSize: 28 },
            { at: cThis - 30, top: 'ntoflame report', lead: 0, fontSize: 28, ease: 20 },
          ]}
          highlights={[
            { from: cCheck + 6, to: cCheck + 84, match: '7 ms in spin_a, then 3 ms in spin_b, forever', label: 'the known answer: 70 / 30', labelPos: 'below' },
            { from: cThis + 4, to: cThis + 104, match: '70.2% (68.9 to 71.4)  spin_a', label: 'what ntoflame measured, this run' },
            { from: cThis + 112, to: cMeas, match: 'share_a 0.7000', tone: 'pass', label: "the program's own clock", labelPos: 'above' },
          ]}
        />
      </div>

      {/* The graded run */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 6, width: contentW, opacity: resA }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <div style={{ fontSize: 50, fontWeight: 700, letterSpacing: -1 }}>
            Share of samples in <span style={{ fontFamily: font.mono }}>spin_a</span>, graded run
          </div>
          <SourceLine>media/spin-70-30-qnx-cpu.svg</SourceLine>
        </div>
        <FlameGraph data={spin} width={contentW} height={4 * 58} style={{ marginTop: 20 }} views={[{ at: 0, x0: 0, x1: spin.total, d0: 0, rowH: 58 }]} reveal={{ start: cMeas + 4, perDepth: 6 }} fontSize={30} />
        <div style={{ marginTop: 26 }}>
          <RangeChart
            width={contentW}
            labelW={470}
            min={66}
            max={74}
            truth={acc.truth}
            truthLabel={`known answer: ${acc.truth}%`}
            ticks={[67, 73]}
            start={cMeas + 24}
            rows={acc.rows.map((r) => ({ label: r.label, value: r.value, lo: r.lo, hi: r.hi, detail: r.count }))}
          />
        </div>
        <SourceLine start={cMeas + 30} style={{ marginTop: 0 }}>
          evidence/accuracy/2cpu/summary.md, 1cpu/summary.md · bars are 95% ranges
        </SourceLine>
      </div>

      {/* Where it ran */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 50, width: contentW, opacity: envA, display: 'flex', gap: 60 }}>
        <div style={{ width: 1100 }}>
          <Nest start={cUpfront} label={env.host}>
            <Nest start={cUpfront + 10} label={env.qemu}>
              <Nest start={cVm - 30} label="the target" accent pad={30}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 24, fontSize: 54, fontWeight: 700, letterSpacing: -1 }}>
                  <QnxLogo height={50} />
                  <span>8.0.0 x86_64 guest</span>
                </div>
                <div style={{ fontFamily: font.mono, fontSize: type.small, color: color.muted, marginTop: 18, whiteSpace: 'nowrap' }}>$ uname -a</div>
                <div style={{ fontFamily: font.mono, fontSize: type.small, color: color.ink, marginTop: 4, whiteSpace: 'nowrap' }}>{env.uname}</div>
              </Nest>
            </Nest>
          </Nest>
          <SourceLine start={cUpfront + 20} style={{ marginTop: 18 }}>
            {env.source}
          </SourceLine>
        </div>
        <div style={{ flex: 1, paddingTop: 30 }}>
          <Rise start={cVm} style={{ fontSize: type.lead, color: color.muted, fontWeight: 600, lineHeight: '58px' }}>A virtual machine, so:</Rise>
          <Rise start={cShares} style={{ fontSize: 84, fontWeight: 700, letterSpacing: -2, lineHeight: '96px', marginTop: 20 }}>
            shares of samples, <span style={{ color: color.accent }}>not timings.</span>
          </Rise>
          <Rise start={cShares + 30} style={{ fontSize: type.body, color: color.muted, marginTop: 36, lineHeight: '48px' }}>
            {numbers.note}
          </Rise>
        </div>
      </div>
    </AbsoluteFill>
  );
};
