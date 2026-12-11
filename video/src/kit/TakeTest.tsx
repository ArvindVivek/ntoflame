// TakeTest: a short composition that proves the take pipeline on the smoke take of video/take/demo.sh
// (marks uname, rec-start, rec-done, pidin). Not part of the film. Render a still with
//   npx remotion still src/index.ts TakeTest out/take-test.png --frame=120
// It fits its own segments (the 4 s recording is a wait, squeezed 2.5x) instead of reading footage/EDL.json.
import React from 'react';
import { AbsoluteFill } from 'remotion';
import { fitSegments } from './edl';
import type { Segment } from './edl';
import { ArchPip, Callout, Camera, ClickRipple, DEMO, DemoTake, LatencyTimer, SpeedBadge } from './demo';
import { color, FPS, type } from './theme';
import { Backdrop, Header } from './UI';

const NEEDS = ['uname', 'rec-start', 'rec-done', 'pidin'];
const ev = DEMO.events;
const ready = !!ev && NEEDS.every((id) => ev.events.some((e) => e.kind === 'mark' && e.id === id));
const mark = (id: string) => (ev?.events.find((e) => e.kind === 'mark' && e.id === id)?.t ?? 0);
const segs: Segment[] = [
  { from: 0, to: 'rec-start', kind: 'action' },
  { from: 'rec-start', to: 'rec-done', kind: 'wait' },
  { from: 'rec-done', to: ev?.seconds ?? 1, kind: 'action' },
];
const WAIT_RATE = 2.5;
const seconds = ready ? mark('rec-start') + (ev!.seconds - mark('rec-done')) + (mark('rec-done') - mark('rec-start')) / WAIT_RATE : 5;
const fit = ready ? fitSegments(segs, seconds, ev!, 'TakeTest') : null;
export const takeTestFrames = Math.round(seconds * FPS);

export const TakeTest: React.FC = () => {
  if (!fit?.ok)
    return (
      <Backdrop>
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontSize: type.lead, color: color.muted }}>
          {fit?.problem ?? 'No smoke take in footage/ (record it with video/take/demo.sh)'}
        </AbsoluteFill>
      </Backdrop>
    );
  return (
    <Backdrop>
      <DemoTake fit={fit}>
        <Camera zooms={[{ at: 'uname' }, { at: 'rec-done', hold: 3 }, { at: 'pidin' }]} />
        <ClickRipple />
        <SpeedBadge />
        <Callout at="uname" text="QNX 8.0 answers over ssh" />
        <Callout at="rec-done" text="Samples recorded on the guest" side="bottom" />
        <Callout at="pidin" text="Threads on the guest" side="bottom" />
        <LatencyTimer from="rec-start" to="rec-done" label="Recording" />
        <ArchPip
          title="ntoflame"
          steps={[
            { id: 'host', label: 'Host CLI', at: 0 },
            { id: 'agent', label: 'Agent on QNX', at: 'rec-start' },
            { id: 'nfl', label: 'Recording back', at: 'rec-done' },
          ]}
        />
      </DemoTake>
      <Header product="ntoflame" label="Live on QNX 8.0" target="8.0 · QEMU guest" />
    </Backdrop>
  );
};
