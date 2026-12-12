// The whole video: one Sequence per scene from data.ts, a persistent header, and either the
// recorded voiceover (when video/voiceover.mp3 exists) or burned-in captions (when it does not).
import React from 'react';
import { Audio, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { product, scenes } from './data';
import { LayoutAudit } from './kit/Audit';
import { fade, FPS } from './kit/theme';
import { sceneFrames, sceneFrom } from './kit/timing';
import { Backdrop, Captions, hasVoiceover, Header } from './kit/UI';
import { BeforeAfter, Close, closeCardAt, WhyQnx } from './scenes/Graphics';
import { Change, Explain, Graph, Instant, Known, Record, Report } from './scenes/Take';

// Scene id -> picture. `hardIn` / `hardOut` skip the fade: across the cuts between take paragraphs, into the dive,
// and between take paragraphs that continue the same stretch of footage.
const pictures: Record<string, { C: React.FC; hardIn?: boolean; hardOut?: boolean }> = {
  instant: { C: Instant, hardIn: true, hardOut: true },
  record: { C: Record, hardIn: true, hardOut: true },
  report: { C: Report, hardIn: true, hardOut: true },
  graph: { C: Graph, hardIn: true },
  'why-qnx': { C: WhyQnx },
  explain: { C: Explain, hardOut: true },
  change: { C: Change, hardIn: true },
  'before-after': { C: BeforeAfter },
  known: { C: Known },
  close: { C: Close, hardOut: true },
};

export const totalFrames = Math.round(scenes[scenes.length - 1].end * FPS);

const SceneWrap: React.FC<{ dur: number; hardIn?: boolean; hardOut?: boolean; children: React.ReactNode }> = ({ dur, hardIn, hardOut, children }) => {
  const frame = useCurrentFrame();
  const a = fade(frame, hardIn ? -100 : 0, hardOut ? dur + 100 : dur, 9);
  return <div style={{ position: 'absolute', inset: 0, opacity: a }}>{children}</div>;
};

export type VideoProps = { captions: 'auto' | 'on' | 'off'; audit?: boolean };

export const Video: React.FC<VideoProps> = ({ captions, audit }) => {
  const frame = useCurrentFrame();
  const current = scenes.find((s) => frame >= sceneFrom(s) && frame < sceneFrom(s) + sceneFrames(s)) ?? scenes[scenes.length - 1];
  // Graphic scenes carry the header (take scenes have the tmux status line); it fades in with the scene and
  // leaves before the end card.
  const local = frame - sceneFrom(current);
  const headerOpacity = Math.min(fade(local, 0, 1e9, 9), current.id === 'close' ? 1 - fade(local, closeCardAt - 9, 1e9, 9) : 1);
  const showCaptions = captions === 'on' || (captions === 'auto' && !hasVoiceover);
  return (
    <Backdrop>
      <div id="ntoflame-root" style={{ position: 'absolute', inset: 0 }}>
      {scenes.map((s) => {
        const p = pictures[s.id];
        if (!p) throw new Error(`no picture for scene "${s.id}"`);
        const dur = sceneFrames(s);
        return (
          <Sequence key={s.id} from={sceneFrom(s)} durationInFrames={dur} name={s.id}>
            <SceneWrap dur={dur} hardIn={p.hardIn} hardOut={p.hardOut}>
              <p.C />
            </SceneWrap>
          </Sequence>
        );
      })}
      {current.label ? <Header product={product.name} label={current.label} target={product.target} opacity={headerOpacity} /> : null}
      {showCaptions ? <Captions scenes={scenes} /> : null}
      {audit ? <LayoutAudit rootId="ntoflame-root" /> : null}
      </div>
      {hasVoiceover ? <Audio src={staticFile('voiceover.wav')} /> : null}
    </Backdrop>
  );
};
