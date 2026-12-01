// Fonts are bundled from npm (no network at render time) so Windows and macOS render the same glyphs.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import { continueRender, delayRender } from 'remotion';

if (typeof document !== 'undefined') {
  const handle = delayRender('loading fonts');
  const faces = ['400 30px Inter', '500 30px Inter', '600 30px Inter', '700 30px Inter', '400 30px "JetBrains Mono"', '700 30px "JetBrains Mono"'];
  Promise.all(faces.map((f) => document.fonts.load(f)))
    .then(() => document.fonts.ready)
    .then(() => continueRender(handle))
    .catch(() => continueRender(handle));
}
