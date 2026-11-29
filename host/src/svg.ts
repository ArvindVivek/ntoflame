// Flame graph SVG writer.
//
// Written from scratch: the reference flamegraph.pl and inferno are CDDL-1.0 and this project
// is Apache-2.0, so neither their code nor their exact look is used here.
//
// The file works three ways:
//   - as a static picture (an <img>, a file preview): boxes, labels and legend are laid out
//     here at `width`, and everything that needs the script stays hidden;
//   - opened on its own in a browser: the inline script takes over the layout, fits the window
//     and adds hover details, click to zoom, search and a reset control;
//   - pasted inline into the HTML report: same script; every class and id is prefixed `nfl-`
//     so the styles cannot leak into the page around it.
import type { FrameKind, Profile } from "./types.ts";

export interface SvgOptions {
  title?: string;
  width?: number;
  perThread?: boolean;
}

// ---- Tuning constants ----------------------------------------------------

const DEFAULT_WIDTH = 1200; // fits a 1280 px laptop window with no scaling
const MIN_WIDTH = 240; // below this not even one label fits; stops a zero-width layout
const PAD = 16; // side gutter; equals the report's phone gutter so embedded graphs line up
const ROW_H = 20; // a 12 px label needs about 16 px; 20 leaves air between rows
const GAP = 1; // background showing between boxes separates same-color neighbors
const FONT_PX = 12; // smallest label size that still reads easily on a laptop
const CHAR_EM = 0.62; // monospace advance is about 0.60 em; rounded up so static labels never overflow
const LABEL_PAD = 5; // space between a box edge and its label
const MIN_LABEL_CHARS = 3; // fewer than three characters says nothing, so the box stays blank
// A box under a quarter pixel cannot be seen or pointed at in the full view, and the long tail
// of such boxes is most of the file size on big profiles. Dropping them leaves a hairline gap
// in the parent, which only becomes visible after zooming in several times.
const MIN_FRAME_PX = 0.25;
const NARROW_PX = 720; // below this the search box no longer fits beside the title
const SEARCH_W = 220; // wide enough for "Search names ( / )" plus a typical function name
const SEARCH_H = 28; // comfortable click and tap target without crowding the title
const RESET_W = 96; // fits "Reset zoom" at 12 px with padding
const LEGEND_MODULES = 4; // more swatches than this stop being readable at a glance
const LEGEND_ROW_H = 20; // one line of 12 px legend text with breathing room
const LEGEND_LABEL_MAX = 28; // longer module names are cut so one item cannot fill a phone row
const SWATCH = 12; // legend swatch size; matches the legend text height
const SANS_CHAR_PX = 7; // generous average advance of 12 px sans text, for the static legend only
const TITLE_MAX_CHARS = 110; // a 16 px semibold title this long still fits the default width
const TOP_WIDE = 108; // header height: title, summary line, two detail lines
const TOP_NARROW = 154; // the same plus a row for the search box and a line for the match count
const SHADES = 3; // per-function lightness steps inside one module color, so neighbors differ
const BASELINE = 14; // label baseline inside a 19 px box: centers 12 px text by eye
const LEGEND_GAP = 14; // space between the bottom row and the legend
const BOTTOM = 12; // padding under the legend
const HINT = "Each box is a function. Wider means more samples. Callers sit below, the functions they call above.";

// ---- Colors --------------------------------------------------------------

export interface FlameTheme {
  bg: string;
  ink: string; // text on the background
  muted: string; // secondary text on the background
  line: string; // borders
  field: string; // input and button fill
  frameInk: string; // text on every box fill
  hover: string; // outline of the box under the pointer
  warm: string[][]; // [module color][shade], running code
  wait: string; // blocked leaves: the base
  waitLine: string; // blocked leaves: the hatch
  unresolved: string;
  base: string; // the "all samples" row and thread rows
}

// Warm module colors as [hue, saturation]: orange, coral, clay, rose and gold. Only five,
// because the warm range is narrow and a sixth (amber was tried) sits too close to a neighbor
// to tell two modules apart. All stay clear of the blue-gray that marks blocked time and of
// the flat gray-beige used for frames with no symbol.
const WARM: readonly (readonly [number, number])[] = [
  [24, 92],
  [8, 84],
  [16, 40],
  [338, 68],
  [51, 88],
];

function hslHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const channel = (n: number): string => {
    const k = (n + h / 30) % 12;
    const v = lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function warmSet(satShift: number, lightness: readonly number[]): string[][] {
  return WARM.map(([h, s]) => lightness.map((l) => hslHex(h, s + satShift, l)));
}

// Fills are light enough in both themes for dark text; tests/host/svg.test.ts checks the
// contrast of every pair.
export const FLAME_THEMES: { light: FlameTheme; dark: FlameTheme } = {
  light: {
    bg: "#fbf8f3",
    ink: "#2a2118",
    muted: "#6e6357",
    line: "#d9cfc2",
    field: "#ffffff",
    frameInk: "#2a1d10",
    hover: "#2a1d10",
    warm: warmSet(0, [72, 77, 82]),
    wait: "#b4c4d5",
    waitLine: "#c4d1de",
    unresolved: "#d8d0c6",
    base: "#e9e2d8",
  },
  dark: {
    bg: "#1b1815",
    ink: "#efe8df",
    muted: "#a99f93",
    line: "#40382f",
    field: "#26211c",
    frameInk: "#1f160c",
    hover: "#fff4e4",
    warm: warmSet(-12, [62, 66, 70]),
    wait: "#8296ab",
    waitLine: "#8fa2b6",
    unresolved: "#a39a8f",
    base: "#b3a99d",
  },
};

// FNV-1a, 32 bit. Small, stable across runs and machines, and spreads short names well.
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Class of the fill for one frame. Exported so tests and the report can name the same colors. */
export function frameClass(kind: FrameKind | "root" | "thread", name: string, module: string): string {
  if (kind === "root") return "nfl-base nfl-root";
  if (kind === "thread") return "nfl-base nfl-thread";
  if (kind === "leaf") return "nfl-wait";
  if (kind === "unresolved") return "nfl-unres";
  return `nfl-w${hash(module) % WARM.length}${hash(name) % SHADES}`;
}

// ---- Text ----------------------------------------------------------------

const XML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

/**
 * Escapes text for XML content and attributes. Characters XML 1.0 forbids, and the
 * C1 controls it discourages (a target-supplied name could carry them), become U+FFFD.
 */
export function escapeXml(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f￾￿]/g, "�")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "�")
    .replace(/[&<>"'\t\n\r]/g, (c) => XML_ESCAPES[c] ?? c);
}

function fmtInt(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");
}

function fmtPx(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function ellipsize(s: string, maxChars: number): string {
  return s.length <= maxChars ? s : `${s.slice(0, Math.max(maxChars - 1, 0))}…`;
}

function frameLabel(name: string, boxWidth: number, charPx: number): string {
  const chars = Math.floor((boxWidth - 2 * LABEL_PAD) / charPx);
  if (chars >= name.length) return name;
  return chars >= MIN_LABEL_CHARS ? `${name.slice(0, chars - 1)}…` : "";
}

// Drawn width of a box whose share of the row is `px` wide: the gap comes off the right edge,
// but slivers keep half their width so they do not vanish.
function boxWidth(px: number): number {
  return Math.max(px - GAP, px / 2);
}

// ---- Tree ----------------------------------------------------------------

interface Node {
  name: string;
  module: string;
  kind: FrameKind | "root" | "thread";
  value: number; // samples through this node
  children: Map<string, Node>;
}

interface Box {
  node: Node;
  depth: number;
  x: number; // first sample of the box, counted from the left edge
}

function child(parent: Node, key: string, name: string, module: string, kind: Node["kind"]): Node {
  let node = parent.children.get(key);
  if (!node) {
    node = { name, module, kind, value: 0, children: new Map() };
    parent.children.set(key, node);
  }
  node.value++;
  return node;
}

function buildTree(profile: Profile, perThread: boolean): Node {
  const root: Node = { name: "all samples", module: "", kind: "root", value: 0, children: new Map() };
  for (const s of profile.samples) {
    root.value++;
    let node = root;
    if (perThread) {
      const named = profile.threads[String(s.tid)];
      node = child(node, `thread\u0000${s.tid}`, named ? `${named} (thread ${s.tid})` : `thread ${s.tid}`, "", "thread");
    }
    for (const index of s.stack) {
      const f = profile.frames[index];
      if (!f) continue;
      node = child(node, `${f.kind}\u0000${f.module}\u0000${f.name}`, f.name, f.module, f.kind);
    }
  }
  return root;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Depth-first, children by name (then module, then kind) so the same profile always gives the
// same picture and two profiles of the same program line up for comparison.
function layoutBoxes(root: Node, minSamples: number): Box[] {
  const out: Box[] = [];
  const walk = (node: Node, depth: number, x: number): void => {
    out.push({ node, depth, x });
    const kids = [...node.children.values()].sort(
      (a, b) => cmp(a.name, b.name) || cmp(a.module, b.module) || cmp(a.kind, b.kind),
    );
    let at = x;
    for (const kid of kids) {
      if (kid.value >= minSamples) walk(kid, depth + 1, at);
      at += kid.value;
    }
  };
  if (root.value > 0) walk(root, 0, 0);
  return out;
}

// ---- Legend --------------------------------------------------------------

interface LegendItem {
  cls: string; // fill class, or "" for a text-only item
  label: string;
}

function legendItems(profile: Profile): LegendItem[] {
  // Rank modules by the samples whose innermost real function is theirs: that is the code
  // actually running (or making the blocking call), which is what the eye lands on.
  const byModule = new Map<string, number>();
  let waits = false;
  let unresolved = false;
  for (const s of profile.samples) {
    for (let i = s.stack.length - 1; i >= 0; i--) {
      const f = profile.frames[s.stack[i] ?? -1];
      if (!f) continue;
      if (f.kind === "leaf") {
        waits = true;
        continue;
      }
      if (f.kind === "unresolved") unresolved = true;
      if (f.kind === "func") byModule.set(f.module, (byModule.get(f.module) ?? 0) + 1);
      break;
    }
  }
  const ranked = [...byModule.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
  const items: LegendItem[] = ranked.slice(0, LEGEND_MODULES).map(([module]) => ({
    cls: `nfl-w${hash(module) % WARM.length}1`,
    label: ellipsize(module || "unknown module", LEGEND_LABEL_MAX),
  }));
  if (ranked.length > LEGEND_MODULES) {
    const more = ranked.length - LEGEND_MODULES;
    items.push({ cls: "", label: `+${more} more ${more === 1 ? "module" : "modules"}` });
  }
  if (waits) items.push({ cls: "nfl-wait", label: "Blocked (waiting, not on a CPU)" });
  if (unresolved) items.push({ cls: "nfl-unres", label: "No symbol name" });
  return items;
}

// ---- Style and script ----------------------------------------------------

function themeCss(t: FlameTheme, bgFallback: string): string {
  const warm = t.warm
    .map((shades, m) => shades.map((color, s) => `.nfl-w${m}${s} rect{fill:${color}}`).join(""))
    .join("");
  return (
    `.nfl-flame{--nfl-ink:${t.ink};--nfl-muted:${t.muted};--nfl-line:${t.line};--nfl-field:${t.field};` +
    `--nfl-frame-ink:${t.frameInk};--nfl-hover:${t.hover}}` +
    // The page that embeds the graph may set --nfl-bg to its own card color. The background
    // on the root also paints the rest of the window when the file is opened on its own.
    `.nfl-flame{background:var(--nfl-bg,${bgFallback})}.nfl-bg{fill:var(--nfl-bg,${bgFallback})}` +
    warm +
    `.nfl-unres rect{fill:${t.unresolved}}.nfl-base rect{fill:${t.base}}` +
    `.nfl-wait-bg{fill:${t.wait}}.nfl-wait-line{fill:${t.waitLine}}`
  );
}

const SANS = `ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace`;

function styleText(): string {
  return (
    themeCss(FLAME_THEMES.light, FLAME_THEMES.light.bg) +
    `@media (prefers-color-scheme:dark){${themeCss(FLAME_THEMES.dark, FLAME_THEMES.dark.bg)}}` +
    `.nfl-flame{font-family:${SANS};display:block}` +
    `.nfl-flame text{fill:var(--nfl-ink);font-size:12px}` +
    `.nfl-flame .nfl-title{font-size:16px;font-weight:600}` +
    `.nfl-flame .nfl-sub,.nfl-flame .nfl-d2,.nfl-flame .nfl-match,.nfl-flame .nfl-lg text{fill:var(--nfl-muted)}` +
    `.nfl-flame .nfl-d1.nfl-name{font-family:${MONO};font-weight:600}` +
    `.nfl-flame .nfl-d1.nfl-hint{fill:var(--nfl-muted)}` +
    `.nfl-f text,.nfl-probe{font-family:${MONO};pointer-events:none}` +
    `.nfl-flame .nfl-f text{fill:var(--nfl-frame-ink);font-size:${FONT_PX}px}` +
    `.nfl-wait rect{fill:url(#nfl-hatch)}` +
    `.nfl-probe{visibility:hidden;font-size:${FONT_PX}px}` +
    // Everything below needs the script, so it stays hidden in a static picture.
    `.nfl-flame:not(.nfl-on) .nfl-live{display:none}` +
    `.nfl-on .nfl-f{cursor:pointer}` +
    `.nfl-on .nfl-f:hover rect{stroke:var(--nfl-hover);stroke-width:1}` +
    `.nfl-anc{opacity:.5}` +
    `.nfl-searching .nfl-f{opacity:.28}` +
    `.nfl-searching .nfl-f.nfl-hit{opacity:1}` +
    `.nfl-hit rect{stroke:var(--nfl-hover);stroke-width:1}` +
    `.nfl-reset{display:none;cursor:pointer}` +
    `.nfl-zoomed .nfl-reset{display:inline}` +
    `.nfl-reset rect{fill:var(--nfl-field);stroke:var(--nfl-line)}` +
    `.nfl-reset:hover rect,.nfl-reset:focus rect{stroke:var(--nfl-muted)}` +
    `.nfl-reset:focus{outline:none}` +
    `.nfl-reset text{text-anchor:middle;pointer-events:none}` +
    `.nfl-flame .nfl-q{box-sizing:border-box;display:block;width:100%;height:100%;margin:0;padding:0 10px;` +
    `font:13px ${SANS};color:var(--nfl-ink);background:var(--nfl-field);border:1px solid var(--nfl-line);` +
    `border-radius:7px;outline:none;-webkit-appearance:none;appearance:none}` +
    `.nfl-flame .nfl-q:focus{border-color:var(--nfl-muted)}` +
    `.nfl-flame .nfl-q::placeholder{color:var(--nfl-muted);opacity:1}`
  );
}

// The script owns the layout once it runs: it reads each box's sample range from data-x and
// data-w, so zooming and resizing are the same code path. It must not contain "]]>".
const SCRIPT = String.raw`(function () {
  'use strict';
  var C = __CONFIG__;
  var me = document.currentScript;
  var svg = (me && me.ownerSVGElement) || document.documentElement;
  var q = function (s) { return svg.querySelector(s); };
  var total = +svg.getAttribute('data-total'), rows = +svg.getAttribute('data-rows');
  var title = q('.nfl-title'), sub = q('.nfl-sub'), d1 = q('.nfl-d1'), d2 = q('.nfl-d2');
  var fo = q('.nfl-fo'), input = q('.nfl-q'), matchEl = q('.nfl-match'), resetEl = q('.nfl-reset');
  var legend = [].slice.call(svg.querySelectorAll('.nfl-lg'));
  var frames = [].slice.call(svg.querySelectorAll('.nfl-f')).map(function (g) {
    var f = {
      g: g, r: g.firstChild, t: g.lastChild,
      x: +g.getAttribute('data-x'), w: +g.getAttribute('data-w'), d: +g.getAttribute('data-d'),
      n: g.getAttribute('data-n') || '', m: g.getAttribute('data-m') || '', on: true
    };
    g._f = f;
    return f;
  });
  var titleFull = title.textContent, subFull = sub.textContent, staticHint = d1.textContent;
  var zoom = null, hover = null, query = '', W = C.width, narrow = false;
  var charW = C.font * C.charEm;

  function pct(part, whole) { return (whole ? part / whole * 100 : 0).toFixed(1) + '%'; }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ','); }
  function has(f, c) { return f.g.classList.contains(c); }

  // Sets the text, then shortens it until it fits: real measurement, because the header uses
  // a proportional font.
  function fit(el, s, avail) {
    el.textContent = s;
    var n = s.length, len = el.getComputedTextLength();
    while (n > 1 && len > avail) {
      n = Math.max(1, Math.min(n - 1, Math.floor(n * avail / len)));
      el.textContent = s.slice(0, n) + '…';
      len = el.getComputedTextLength();
    }
  }

  function layout() {
    W = Math.max(svg.getBoundingClientRect().width || C.width, C.minWidth);
    narrow = W < C.narrow;
    var inner = W - 2 * C.pad, top = narrow ? C.topNarrow : C.top, dy = top - C.top;
    // Narrow: the search box gets its own row (with the reset button beside it) and the match
    // count a line below; wide: both sit on the title row.
    var sw = narrow ? Math.min(C.searchW, inner - C.resetW - 10) : C.searchW;
    fit(title, titleFull, narrow ? inner : inner - sw - 170);
    fit(sub, subFull, narrow ? inner : inner - sw - 16);
    fo.setAttribute('width', sw);
    fo.setAttribute('x', narrow ? C.pad : W - C.pad - sw);
    fo.setAttribute('y', narrow ? 62 : 12);
    matchEl.setAttribute('text-anchor', narrow ? 'start' : 'end');
    matchEl.setAttribute('x', narrow ? C.pad : W - C.pad - sw - 12);
    matchEl.setAttribute('y', narrow ? 106 : 31);
    d1.setAttribute('y', 78 + dy);
    d2.setAttribute('y', 95 + dy);
    resetEl.setAttribute('transform', 'translate(' + (W - C.pad - C.resetW) + ' ' + (narrow ? 63 : 70) + ')');

    var z0 = zoom ? zoom.x : 0, zw = zoom ? zoom.w : total;
    frames.forEach(function (f) {
      var anc = zoom !== null && f.d < zoom.d && f.x <= z0 && f.x + f.w >= z0 + zw;
      var inside = f.x >= z0 && f.x + f.w <= z0 + zw && (zoom === null || f.d >= zoom.d);
      f.on = anc || inside;
      f.g.style.display = f.on ? '' : 'none';
      if (!f.on) return;
      var px = anc ? 0 : (f.x - z0) / zw * inner, pw = anc ? inner : f.w / zw * inner;
      var rw = Math.max(pw - C.gap, pw / 2), y = top + (rows - 1 - f.d) * C.rowH;
      f.g.classList.toggle('nfl-anc', anc);
      f.r.setAttribute('x', (C.pad + px).toFixed(2));
      f.r.setAttribute('y', y);
      f.r.setAttribute('width', rw.toFixed(2));
      var chars = Math.floor((rw - 2 * C.labelPad) / charW);
      f.t.textContent = chars >= f.n.length ? f.n : chars >= C.minChars ? f.n.slice(0, chars - 1) + '…' : '';
      f.t.setAttribute('x', (C.pad + px + C.labelPad).toFixed(2));
      f.t.setAttribute('y', y + C.baseline);
    });

    var lx = C.pad, ly = top + rows * C.rowH + C.legendGap;
    legend.forEach(function (g) {
      var w = g.lastChild.getComputedTextLength() + (g.firstChild === g.lastChild ? 0 : C.swatch + 6);
      if (lx > C.pad && lx + w > W - C.pad) { lx = C.pad; ly += C.legendRow; }
      g.setAttribute('transform', 'translate(' + lx.toFixed(1) + ' ' + ly + ')');
      lx += w + 18;
    });
    svg.setAttribute('height', ly + (legend.length ? C.legendRow : 0) + C.bottom);
  }

  function describe(f) {
    var s = num(f.w) + (f.w === 1 ? ' sample' : ' samples') + ' · ' + pct(f.w, total) + ' of all samples';
    if (zoom && f !== zoom && f.d > zoom.d) s += ' · ' + pct(f.w, zoom.w) + ' of the zoomed box';
    if (has(f, 'nfl-wait')) return 'Blocked, not using a CPU · ' + s;
    if (has(f, 'nfl-unres')) return 'Address with no symbol name' + (f.m ? ' in ' + f.m : '') + ' · ' + s;
    if (has(f, 'nfl-thread')) return 'One thread · ' + s;
    if (has(f, 'nfl-root')) return 'Every sample in this profile · ' + s;
    return (f.m ? 'in ' + f.m + ' · ' : '') + s;
  }

  function show() {
    var f = hover || zoom, avail = W - 2 * C.pad - (zoom && !narrow ? C.resetW + 12 : 0);
    d1.setAttribute('class', f ? 'nfl-d1 nfl-name' : 'nfl-d1 nfl-hint');
    if (f) {
      fit(d1, f.n, avail);
      fit(d2, (hover ? '' : 'Zoomed in · ') + describe(f), avail);
    } else if (!total) {
      fit(d1, staticHint, avail);
      d2.textContent = '';
    } else {
      fit(d1, narrow ? 'Wider box = more samples. Callers sit below.' : staticHint, avail);
      fit(d2, narrow ? 'Tap a box to zoom in.' : 'Hover a box for details. Click it to zoom in. Press / to search.', avail);
    }
  }

  function setZoom(f) {
    zoom = f;
    svg.classList.toggle('nfl-zoomed', zoom !== null);
    layout();
    show();
  }

  function search(text) {
    query = text.trim().toLowerCase();
    var spans = [];
    frames.forEach(function (f) {
      var hit = query !== '' && !has(f, 'nfl-root') && (f.n + ' ' + f.m).toLowerCase().indexOf(query) >= 0;
      f.g.classList.toggle('nfl-hit', hit);
      if (hit) spans.push([f.x, f.x + f.w]);
    });
    // A match inside another match must not count twice: add up the union of the ranges.
    spans.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var covered = 0, end = 0;
    spans.forEach(function (s) {
      if (s[1] > end) { covered += s[1] - Math.max(s[0], end); end = s[1]; }
    });
    svg.classList.toggle('nfl-searching', query !== '');
    matchEl.textContent = query === '' ? '' : spans.length ? pct(covered, total) + ' of samples match' : 'No match';
  }

  function frameOf(e) {
    var g = e.target && e.target.closest ? e.target.closest('.nfl-f') : null;
    return g ? g._f : null;
  }

  svg.addEventListener('mouseover', function (e) { hover = frameOf(e); show(); });
  svg.addEventListener('mouseleave', function () { hover = null; show(); });
  svg.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('.nfl-reset')) { setZoom(null); return; }
    var f = frameOf(e);
    if (f && f !== zoom) setZoom(f.d === 0 ? null : f);
  });
  resetEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setZoom(null); }
  });
  input.addEventListener('input', function () { search(input.value); });
  document.addEventListener('keydown', function (e) {
    var typing = /^(input|textarea|select)$/i.test((e.target && e.target.tagName) || '');
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      input.focus();
      input.select();
    } else if (e.key === 'Escape') {
      if (query !== '') { input.value = ''; search(''); }
      else if (zoom) setZoom(null);
      input.blur();
    }
  });

  svg.classList.add('nfl-on');
  svg.removeAttribute('viewBox');
  svg.setAttribute('width', '100%');
  // Measure the real label font once; the built-in estimate only has to be safe, not exact.
  var probe = q('.nfl-probe'), probeLen = probe ? probe.getComputedTextLength() : 0;
  if (probeLen > 0) charW = probeLen / probe.textContent.length * 1.02;
  layout();
  show();
  window.addEventListener('resize', function () { layout(); show(); });
})();`;

function scriptText(): string {
  const config = {
    width: DEFAULT_WIDTH,
    minWidth: MIN_WIDTH,
    pad: PAD,
    rowH: ROW_H,
    gap: GAP,
    font: FONT_PX,
    charEm: CHAR_EM,
    labelPad: LABEL_PAD,
    minChars: MIN_LABEL_CHARS,
    narrow: NARROW_PX,
    searchW: SEARCH_W,
    resetW: RESET_W,
    top: TOP_WIDE,
    topNarrow: TOP_NARROW,
    baseline: BASELINE,
    legendGap: LEGEND_GAP,
    legendRow: LEGEND_ROW_H,
    swatch: SWATCH,
    bottom: BOTTOM,
  };
  return SCRIPT.replace("__CONFIG__", JSON.stringify(config));
}

// ---- Writer --------------------------------------------------------------

export function toSvg(profile: Profile, opts: SvgOptions = {}): string {
  const width = Math.max(Math.round(opts.width ?? DEFAULT_WIDTH), MIN_WIDTH);
  const inner = width - 2 * PAD;
  const root = buildTree(profile, opts.perThread ?? false);
  const total = root.value;
  const boxes = layoutBoxes(root, total > 0 ? (total * MIN_FRAME_PX) / inner : 0);
  const rows = boxes.reduce((max, b) => Math.max(max, b.depth + 1), 0);
  const charPx = FONT_PX * CHAR_EM;

  const title = ellipsize(opts.title ?? `Flame graph: ${profile.source || "profile"}`, TITLE_MAX_CHARS);
  const modeText = profile.mode === "wall" ? "wall-clock time (running and blocked)" : "CPU time only";
  const sub = `${fmtInt(total)} ${total === 1 ? "sample" : "samples"} · ${modeText} · ${profile.hz} Hz · pid ${profile.pid}`;
  const hint = total > 0 ? HINT : "This profile has no samples, so there is nothing to draw.";

  const frameMarkup = boxes.map((b) => {
    const { node } = b;
    const px = (b.x / total) * inner;
    const w = boxWidth((node.value / total) * inner);
    const y = TOP_WIDE + (rows - 1 - b.depth) * ROW_H;
    const moduleAttr = node.module ? ` data-m="${escapeXml(node.module)}"` : "";
    return (
      `<g class="nfl-f ${frameClass(node.kind, node.name, node.module)}" data-x="${b.x}" data-w="${node.value}" ` +
      `data-d="${b.depth}" data-n="${escapeXml(node.name)}"${moduleAttr}>` +
      `<rect x="${fmtPx(PAD + px)}" y="${y}" width="${fmtPx(w)}" height="${ROW_H - GAP}" rx="2"/>` +
      `<text x="${fmtPx(PAD + px + LABEL_PAD)}" y="${y + BASELINE}">${escapeXml(frameLabel(node.name, w, charPx))}</text></g>`
    );
  });

  // Static legend flow with estimated text widths; the script redoes it with real ones.
  let lx = PAD;
  let ly = TOP_WIDE + rows * ROW_H + LEGEND_GAP;
  const items = legendItems(profile);
  const legendMarkup = items.map((item) => {
    const w = item.label.length * SANS_CHAR_PX + (item.cls ? SWATCH + 6 : 0);
    if (lx > PAD && lx + w > width - PAD) {
      lx = PAD;
      ly += LEGEND_ROW_H;
    }
    const swatch = item.cls ? `<g class="${item.cls}"><rect width="${SWATCH}" height="${SWATCH}" rx="2"/></g>` : "";
    const out =
      `<g class="nfl-lg" transform="translate(${lx} ${ly})">${swatch}` +
      `<text x="${item.cls ? SWATCH + 6 : 0}" y="10">${escapeXml(item.label)}</text></g>`;
    lx += w + 18;
    return out;
  });
  const height = ly + (items.length > 0 ? LEGEND_ROW_H : 0) + BOTTOM;

  const desc =
    `Flame graph of ${fmtInt(total)} samples. Each box is a function and its width is the share of samples ` +
    `it appears in. Warm colors are code running on a CPU, colored by module. Blue-gray boxes are time spent blocked.`;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" class="nfl-flame" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}" data-total="${total}" data-rows="${rows}">`,
    `<title>${escapeXml(title)}</title>`,
    `<desc>${escapeXml(desc)}</desc>`,
    `<style>${styleText()}</style>`,
    // Hatching marks blocked time by texture as well as color, so it still stands apart in
    // grayscale and for readers who cannot tell the two color families apart.
    `<defs><pattern id="nfl-hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">` +
      `<rect class="nfl-wait-bg" width="6" height="6"/><rect class="nfl-wait-line" width="2" height="6"/></pattern></defs>`,
    `<rect class="nfl-bg" width="100%" height="100%"/>`,
    `<text class="nfl-title" x="${PAD}" y="30">${escapeXml(title)}</text>`,
    `<text class="nfl-sub" x="${PAD}" y="50">${escapeXml(sub)}</text>`,
    `<text class="nfl-d1 nfl-hint" x="${PAD}" y="78">${escapeXml(hint)}</text>`,
    `<text class="nfl-d2 nfl-live" x="${PAD}" y="95"></text>`,
    `<g class="nfl-live">` +
      `<text class="nfl-match" x="${width - PAD - SEARCH_W - 12}" y="31" text-anchor="end"></text>` +
      `<foreignObject class="nfl-fo" x="${width - PAD - SEARCH_W}" y="12" width="${SEARCH_W}" height="${SEARCH_H}">` +
      `<input xmlns="http://www.w3.org/1999/xhtml" class="nfl-q" type="search" placeholder="Search names ( / )" ` +
      `aria-label="Search function and module names" autocomplete="off" spellcheck="false"/></foreignObject>` +
      `<g class="nfl-reset" role="button" tabindex="0" aria-label="Reset zoom" transform="translate(${width - PAD - RESET_W} 70)">` +
      `<rect width="${RESET_W}" height="26" rx="7"/><text x="${RESET_W / 2}" y="17">Reset zoom</text></g>` +
      `</g>`,
    `<g class="nfl-frames"><text class="nfl-probe" x="0" y="0">0000000000</text>`,
    ...frameMarkup,
    `</g>`,
    `<g class="nfl-legend">${legendMarkup.join("")}</g>`,
    `<script type="text/javascript"><![CDATA[${scriptText()}]]></script>`,
    `</svg>`,
    ``,
  ].join("\n");
}
