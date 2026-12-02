// The whole video: one Sequence per scene from data.ts, a persistent header, and either the
// recorded voiceover (when video/voiceover.mp3 exists) or burned-in captions (when it does not).
import React from 'react';
import { Audio, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { product, scenes } from './data';
import { LayoutAudit } from './kit/Audit';
import { fade, FPS } from './kit/theme';
import { sceneFrames, sceneFrom } from './kit/timing';
import { Backdrop, Captions, hasVoiceover, Header } from './kit/UI';
import { S1Problem } from './scenes/S1Problem';
import { S2Demo } from './scenes/S2Demo';
import { S3Found } from './scenes/S3Found';
import { S4Qnx } from './scenes/S4Qnx';
import { S5Trust } from './scenes/S5Trust';
import { S6Claude } from './scenes/S6Claude';
import { Outro, S6Close } from './scenes/S6Close';

// Scene id -> picture. `hardIn` / `hardOut` skip the fade where two scenes share a picture.
const pictures: Record<string, { C: React.FC; hardIn?: boolean; hardOut?: boolean }> = {
  problem: { C: S1Problem, hardIn: true },
  demo: { C: S2Demo, hardOut: true },
  found: { C: S3Found, hardIn: true },
  qnx: { C: S4Qnx },
  trust: { C: S5Trust },
  claude: { C: S6Claude },
  close: { C: S6Close },
  outro: { C: Outro, hardOut: true },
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
      {current.label ? <Header product={product.name} label={current.label} target={product.target} /> : null}
      {showCaptions ? <Captions scenes={scenes} /> : null}
      {audit ? <LayoutAudit rootId="ntoflame-root" /> : null}
      </div>
      {hasVoiceover ? <Audio src={staticFile('voiceover.wav')} /> : null}
    </Backdrop>
  );
};
