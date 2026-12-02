// The full disclosure, lower left, on every scene that shows a terminal recording (the header badge carries the short form).
import React from 'react';
import { band, color, space } from '../kit/theme';
import { fade } from '../kit/theme';
import { product } from '../data';
import { Chip } from '../kit/UI';
import { useCurrentFrame } from 'remotion';

export const TargetChip: React.FC<{ from: number; to: number }> = ({ from, to }) => {
  const frame = useCurrentFrame();
  const a = fade(frame, from, to, 12);
  if (a <= 0) return null;
  return (
    <div style={{ position: 'absolute', left: space.margin, top: band.contentBottom - 58, opacity: a }}>
      <Chip tone={color.muted} style={{ color: color.ink }}>{product.disclosure}</Chip>
    </div>
  );
};
