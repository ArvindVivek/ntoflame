// Scene 4: what is QNX-specific. Message passing makes the wait label possible; then the lesson
// the guest taught about reading another CPU's registers, with the measured agreement.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, flames, numbers, scene } from '../data';
import { ArchDiagram } from '../kit/ArchDiagram';
import { BarChart, SourceLine } from '../kit/Charts';
import { Terminal } from '../kit/Terminal';
import { band, color, contentW, fade, font, space, tw, type } from '../kit/theme';
import { cue, sceneFrames } from '../kit/timing';
import { Chip, QnxLogo, Rise, SceneTitle } from '../kit/UI';
import { TERM_BOTTOM, TERM_TITLE } from './layout';
import { TargetChip } from './TargetChip';

const s = scene('qnx');
const total = sceneFrames(s);
const cFile = cue(s, 'File access works');
const cKernel = cue(s, 'so the kernel records');
const cAsks = cue(s, 'and the tool reads it');
const cTaught = cue(s, 'A subtlety appeared');
const cWhen = cue(s, 'Reading the registers');
const cOne4 = cue(s, 'about one time in five');
const cPause = cue(s, 'even after the thread');
const cHad = cue(s, 'The sampler therefore waits');
const cAfter = cue(s, 'after which the readings');
const c999 = cue(s, 'essentially every time');

const pal = flames.sqliteWall.palette;
const hatch = `repeating-linear-gradient(45deg, ${pal['wait-bg']} 0 8px, ${pal['wait-line']} 8px 12px)`;

export const S4Qnx: React.FC = () => {
  const frame = useCurrentFrame();
  const introA = fade(frame, 0, cFile - 2, 12);
  const msgA = fade(frame, cFile, cTaught - 2, 14);
  const staleA = fade(frame, cTaught, cAfter - 14, 14);
  const chartA = tw(frame, cAfter - 12, 16);
  const r = numbers.staleRead;
  const tone = (res: string) => (res === 'PASS' ? color.pass : color.fail);
  return (
    <AbsoluteFill>
      {/* The label, and where it comes from */}
      <div style={{ position: 'absolute', left: space.margin, top: 250, width: contentW, opacity: introA }}>
        <Rise start={4} style={{ display: 'inline-block', padding: '18px 34px', borderRadius: 10, background: hatch, fontFamily: font.mono, fontSize: 64, fontWeight: 700, color: color.accentInk }}>
          [REPLY: waiting on devb-eide]
        </Rise>
        <Rise start={16} style={{ display: 'flex', alignItems: 'center', gap: 28, marginTop: 64, fontSize: type.title, fontWeight: 700, letterSpacing: -1.5 }}>
          <span>That label only makes sense on</span>
          <QnxLogo height={62} />
        </Rise>
      </div>

      {/* Message passing */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, opacity: msgA }}>
        <Terminal
          clip={clips.reply}
          width={contentW}
          height={300}
          title={TERM_TITLE}
          badge="real recording"
          timeMap={[
            [cFile, 12.7],
            [cFile + 18, 14.12],
            [cFile + 50, 15.05],
          ]}
          camera={[{ at: 0, top: "The blocked thread's stack", lead: 0, fontSize: 28 }]}
          highlights={[{ from: cFile + 62, to: cTaught, match: '[REPLY: waiting on nftarget]', dim: false }]}
        />
        <ArchDiagram
          width={contentW}
          height={380}
          style={{ marginTop: 44 }}
          nodes={[
            { id: 'client', x: 0, y: 20, w: 520, h: 150, title: 'client thread', sub: 'sends a message, waits', at: cFile + 10 },
            { id: 'server', x: 1240, y: 20, w: 520, h: 150, title: 'server process', sub: 'a driver or a service', at: cFile + 22 },
            { id: 'kernel', x: 560, y: 210, w: 640, h: 150, title: 'kernel', sub: 'knows who each thread waits on', tone: 'wait', at: cKernel, adorn: <QnxLogo height={26} /> },
            { id: 'tool', x: 0, y: 210, w: 400, h: 150, title: 'ntoflame', sub: 'reads it', mono: true, tone: 'accent', at: cAsks },
          ]}
          edges={[
            { from: 'client', to: 'server', at: cFile + 30, label: 'file I/O = a message', offset: -30, packets: { from: cFile + 40, to: cKernel + 30 } },
            { from: 'server', to: 'client', at: cFile + 70, label: 'the awaited reply', offset: 30, labelSide: 'b', tone: 'wait', dashed: true },
            { from: 'tool', to: 'kernel', at: cAsks + 8, tone: 'accent', packets: { from: cAsks + 16, to: cTaught } },
          ]}
        />
      </div>

      {/* The stale-register probe */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, opacity: staleA }}>
        <Terminal
          clip={clips.stale}
          width={contentW}
          height={TERM_BOTTOM - band.contentTop}
          title={TERM_TITLE}
          badge="re-run, values vary"
          timeMap={[
            [cTaught, 0.1],
            [cTaught + 24, 1.65],
            [cWhen - 14, 4.6],
            [cWhen - 8, 4.75],
            [cWhen + 14, 6.25],
            [cOne4 - 16, 6.4],
            [cOne4 - 6, 11.15],
            [cPause - 40, 12.2],
            [cPause - 34, 12.35],
            [cPause - 14, 13.85],
            [cPause + 14, 14.0],
            [cPause + 22, 22.75],
          ]}
          camera={[
            { at: 0, top: 0, fontSize: 28 },
            { at: cPause - 40, top: 4, fontSize: 28, ease: 24 },
          ]}
          highlights={[
            { from: cOne4, to: cPause - 4, match: 'RESULT P5 FAIL variant=nohold', whole: true, tone: 'fail' },
            { from: cPause + 28, to: cHad - 2, match: 'RESULT P5 FAIL variant=hold ', whole: true, tone: 'fail' },
            { from: cHad + 4, to: cAfter, match: 'RESULT P5 PASS variant=hold+wait', whole: true, tone: 'pass' },
          ]}
        />
      </div>

      <TargetChip from={cFile} to={cAfter - 14} />
      {/* What each of the three probe runs shows, in the slot row under the terminal */}
      <div style={{ position: 'absolute', right: space.margin, top: band.contentBottom - 58, opacity: staleA }}>
        <Rise start={cOne4} end={cPause - 4} style={{ position: 'absolute', right: 0, whiteSpace: 'nowrap' }}>
          <Chip tone={color.fail} filled>no pause: stale reads</Chip>
        </Rise>
        <Rise start={cPause + 28} end={cHad - 2} style={{ position: 'absolute', right: 0, whiteSpace: 'nowrap' }}>
          <Chip tone={color.fail} filled>pause first: still not enough</Chip>
        </Rise>
        <Rise start={cHad + 4} end={cAfter} style={{ position: 'absolute', right: 0, whiteSpace: 'nowrap' }}>
          <Chip tone={color.pass} filled>pause, then wait until stopped</Chip>
        </Rise>
      </div>

      {/* The graded run */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 20, width: contentW, opacity: chartA }}>
        <SceneTitle title="Register reads that were correct" size={64} start={cAfter - 12} />
        <div style={{ marginTop: 44 }}>
          <BarChart
            width={contentW}
            labelW={600}
            max={100}
            start={cAfter}
            starts={[cAfter - 4, cAfter + 6, c999 - 38]}
            rowH={150}
            rows={r.rows.map((x) => ({ label: x.label, value: x.percent, decimals: 1, suffix: '%', tone: tone(x.result), tag: x.result }))}
          />
        </div>
        <SourceLine start={cAfter + 10} style={{ marginTop: 26 }}>
          {r.reads.toLocaleString('en-US')} reads each
        </SourceLine>
      </div>
      <div style={{ display: 'none' }}>{total}</div>
    </AbsoluteFill>
  );
};
