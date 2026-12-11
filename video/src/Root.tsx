import './kit/fonts';
import React from 'react';
import { Composition, Still } from 'remotion';
import { FPS, H, W } from './kit/theme';
import { TakeTest, takeTestFrames } from './kit/TakeTest';
import { Thumbnail } from './scenes/S6Close';
import { totalFrames, Video, VideoProps } from './Video';

export const Root: React.FC = () => (
  <>
    <Composition id="Demo" component={Video} durationInFrames={totalFrames} fps={FPS} width={W} height={H} defaultProps={{ captions: 'auto', audit: false } satisfies VideoProps} />
    <Still id="Thumbnail" component={Thumbnail} width={1280} height={720} />
    {/* Pipeline check on the smoke take (video/take/demo.sh); not part of the film. */}
    <Composition id="TakeTest" component={TakeTest} durationInFrames={takeTestFrames} fps={FPS} width={W} height={H} />
  </>
);
