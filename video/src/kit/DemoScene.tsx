// Default picture for a scene listed in footage/EDL.json: its stretch of the real take, large, with the
// camera following typing and boxed marks, focus rings on typed lines, and a speed label on sped-up stretches.
// For callouts, the latency timer or the architecture panel, write a scene of your own on the same parts.
import React from 'react';
import { Camera, ClickRipple, Cursor, DemoTake, SpeedBadge } from './demo';

export const DemoScene: React.FC<{ id: string }> = ({ id }) => (
  <DemoTake scene={id}>
    <Camera auto />
    <Cursor />
    <ClickRipple />
    <SpeedBadge />
  </DemoTake>
);
