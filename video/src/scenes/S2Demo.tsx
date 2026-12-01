// Scene 2: the live demo on QNX. The real terminal recording, the architecture while the one
// command runs, then the real flame graph building up.
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { clips, flames, numbers, scene } from '../data';
import { ArchDiagram } from '../kit/ArchDiagram';
import { Counter, SourceLine } from '../kit/Charts';
import { FlameGraph } from '../kit/FlameGraph';
import { Terminal } from '../kit/Terminal';
import { band, color, contentW, easeInOut, fade, font, lerp, space, tw, type } from '../kit/theme';
import { cue } from '../kit/timing';
import { Chip, QnxLogo, Rise } from '../kit/UI';
import { FLAME, fullView, TERM_TITLE } from './layout';

const s = scene('demo');
const cHere = cue(s, "Here I'm pointing");
const cCmd = cue(s, 'That one command');
const cCopies = cue(s, 'copies a small agent');
const cSamples = cue(s, 'samples every');
const c499 = cue(s, '499 times');
const cBrings = cue(s, 'and brings the recording');
const cNoRebuild = cue(s, 'with no rebuild');
const cOneMore = cue(s, 'One more command');
const cGraph = cue(s, 'this flame graph', -0.3);
const cWider = cue(s, 'where the wider');

export const S2Demo: React.FC = () => {
  const frame = useCurrentFrame();
  const fullH = band.contentBottom - band.contentTop;
  const shrink = tw(frame, cCmd + 14, 22, easeInOut);
  const termH = lerp(fullH, 318, shrink);
  const termA = 1 - tw(frame, cGraph - 6, 14);
  const diagA = fade(frame, cCmd + 24, cOneMore + 6, 14);
  const flameA = tw(frame, cGraph, 12);
  const data = flames.sqliteWall;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop, opacity: termA }}>
        <Terminal
          clip={clips.record}
          width={contentW}
          height={termH}
          title={TERM_TITLE}
          badge="real recording"
          timeMap={[
            [0, 0.1],
            [22, 1.52],
            [50, 2.45],
            [cHere - 12, 3.5],
            [cHere, 3.7],
            [cHere + 26, 5.25],
            [cHere + 74, 9.35],
            [cHere + 102, 10.3],
            [cCmd - 22, 11.5],
            [cCmd - 10, 11.65],
            [cCmd + 4, 13.12],
            [cBrings + 24, 13.3],
            [cBrings + 44, 24.7],
            [cOneMore - 12, 25.0],
            [cOneMore - 4, 31.12],
            [cOneMore + 30, 32.05],
          ]}
          camera={[
            { at: 0, top: 0, fontSize: 28 },
            { at: cCmd + 14, top: 'ntoflame record', lead: 0, fontSize: 32, ease: 22 },
            { at: cBrings + 30, top: 'ntoflame record', lead: 0, fontSize: 28, ease: 14 },
            { at: cOneMore - 12, top: 'ntoflame svg', lead: 0, fontSize: 32, ease: 16 },
          ]}
          highlights={[
            { from: 54, to: cHere + 20, match: 'QNX ntoflame 8.0.0', whole: true, label: 'the target: QNX 8.0, a QEMU guest' },
            { from: cHere + 30, to: cCmd - 16, match: './speedtest1', dim: false },
            { from: cCmd + 26, to: cBrings + 40, match: 'ntoflame record', dim: false },
            { from: cBrings + 50, to: cOneMore - 14, match: 'at 499 per second' },
            { from: cOneMore + 24, to: cGraph, match: 'ntoflame svg', dim: false },
          ]}
        />
      </div>

      {/* Architecture, while the narration walks through what the one command does */}
      <div style={{ position: 'absolute', left: space.margin, top: band.contentTop + 318 + 36, opacity: diagA }}>
        <ArchDiagram
          width={contentW}
          height={430}
          nodes={[
            { id: 'guest', x: 720, y: 24, w: 1040, h: 322, title: '8.0 guest, under QEMU', container: true, at: cCmd + 26, adorn: <QnxLogo height={24} /> },
            { id: 'host', x: 0, y: 96, w: 470, h: 150, title: 'ntoflame', sub: 'host CLI, TypeScript on Node', mono: true, tone: 'accent', at: cCmd + 26 },
            { id: 'agent', x: 760, y: 96, w: 400, h: 150, title: 'ntoflame-agent', sub: 'a small C program', mono: true, at: cCopies + 6 },
            { id: 'target', x: 1350, y: 96, w: 370, h: 150, title: 'speedtest1', sub: "each thread's call stack", mono: true, at: cSamples },
          ]}
          edges={[
            { from: 'host', to: 'agent', at: cCopies, label: 'ssh: the agent', offset: -34, tone: 'accent', packets: { from: cCopies + 8, to: cSamples } },
            { from: 'agent', to: 'target', at: cSamples + 6, label: '/proc/<pid>', tone: 'accent', packets: { from: cSamples + 14, to: cBrings + 10, period: 14 } },
            { from: 'agent', to: 'host', at: cBrings, label: 'the recording', offset: 34, labelSide: 'b', packets: { from: cBrings + 8, to: cNoRebuild + 30 } },
          ]}
        />
        <Rise start={c499} style={{ position: 'absolute', left: 1005, top: 262, width: 500, textAlign: 'center', fontFamily: font.sans, fontSize: type.body, color: color.muted, lineHeight: '60px' }}>
          <span style={{ fontSize: 54, fontWeight: 700, color: color.accent }}>
            <Counter value={numbers.sampleRate.value} start={c499} dur={24} />
          </span>{' '}
          samples a second
        </Rise>
        <div style={{ position: 'absolute', left: 0, top: 290, display: 'flex', gap: 18 }}>
          <Chip start={cNoRebuild}>no rebuild</Chip>
          <Chip start={cNoRebuild + 12}>no IDE</Chip>
        </div>
      </div>

      {/* The real flame graph */}
      <div style={{ position: 'absolute', left: FLAME.x, top: FLAME.top, opacity: flameA }}>
        <FlameGraph data={data} width={FLAME.width} height={FLAME.height} views={[fullView(0)]} reveal={{ start: cGraph, perDepth: 5 }} />
      </div>
      <div style={{ position: 'absolute', right: space.margin, top: band.contentTop + 8, textAlign: 'right', opacity: flameA }}>
        <Rise start={cGraph + 20} style={{ fontSize: type.lead, fontWeight: 700, lineHeight: '54px' }}>
          SQLite's benchmark on QNX 8.0
        </Rise>
        <Rise start={cWider} style={{ fontSize: type.body, color: color.accent, fontWeight: 600, lineHeight: '48px' }}>
          wider box = more of the time
        </Rise>
        <SourceLine start={cGraph + 30} style={{ marginTop: 4 }}>
          {data.source} · {numbers.sqlite.samples.toLocaleString('en-US')} samples, {numbers.sqlite.seconds} s
        </SourceLine>
      </div>
    </AbsoluteFill>
  );
};
