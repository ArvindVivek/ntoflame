// The edit decision list (EDL) for a film built on one continuous real recording of the app (the "take").
// footage/EDL.json maps each demo scene (its id in src/data.ts, "demo") to stretches of the take; fitSegments decides
// how fast each stretch plays so the footage fills the narrated scene exactly.
// From hackathon-kit/templates/video/motion/src/edl.ts; the one change is the optional mark value. Pure, erasable TypeScript (no enums,
// namespaces or parameter properties): the tests run it directly in Node, scripts/take.mjs transpiles it with
// the TypeScript compiler (any Node 20+), and Remotion bundles it for the scenes.

export type TakeEvent =
  | { t: number; kind: "move"; x: number; y: number } // pointer position, take pixels, throttled to ~30/s
  | { t: number; kind: "click"; x: number; y: number }
  | { t: number; kind: "key"; x: number; y: number; w: number; h: number } // typing into the focused field (its box)
  | { t: number; kind: "mark"; id: string; label?: string; value?: string; box?: [number, number, number, number] }; // named moment; value: text read from the screen at that moment

/** footage/take.events.json. t is seconds from the first frame of take.mp4; coordinates are take-video pixels. */
export type TakeEvents = { take: "take.mp4"; width: number; height: number; seconds: number; events: TakeEvent[] };

export type Segment = { from: number | string; to: number | string; kind: "action" | "wait"; audio?: boolean };
/** footage/EDL.json, written by hand after recording. Key = scene id as in src/data.ts ("demo"). */
export type Edl = { scenes: Record<string, Segment[]> };

/** One stretch of the take placed in the scene. All times in seconds. */
export type Piece = { takeFrom: number; takeTo: number; rate: number; sceneFrom: number; sceneTo: number; kind: "action" | "wait"; audio: boolean };
export type Fit = { pieces: Piece[]; holdSeconds: number; ok: boolean; problem?: string };

// Tuning. Each limit is where the footage stops looking honest or natural.
export const MAX_ACTION_RATE = 1.15; // a click or typing sped up more than 15% looks fake
export const MIN_ACTION_RATE = 0.9; // slowed more than 10% the cursor looks sluggish
export const MAX_WAIT_RATE = 12; // waiting (a spinner, a model thinking) may be squeezed hard, but past 12x it flickers
export const MAX_HOLD = 1.5; // a freeze on the last frame longer than this reads as a stalled video

/** A take time in seconds, or the time of a named mark from take.events.json. */
export function resolveTime(v: number | string, events: TakeEvents): number {
  if (typeof v === "number") return v;
  const m = events.events.find((e) => e.kind === "mark" && e.id === v);
  if (!m) {
    const known = events.events.flatMap((e) => (e.kind === "mark" ? [e.id] : []));
    throw new Error(`unknown mark "${v}" (take.events.json has: ${known.length ? known.join(", ") : "no marks"})`);
  }
  return m.t;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Fits a scene's EDL segments to its narrated length. In order:
 *  1. actions play at 1x;
 *  2. if the actions alone overflow the scene, they speed up to at most 1.15x (and no wait fits then);
 *  3. waits absorb the remaining time (never below 1x, never above 12x);
 *  4. if the footage is still short with waits at 1x, actions slow to no less than 0.9x;
 *  5. any time left is a freeze on the last frame (holdSeconds), at most 1.5 s.
 * `id` only names the scene in problem messages.
 */
export function fitSegments(segs: Segment[], sceneSeconds: number, events: TakeEvents, id = "this scene"): Fit {
  const bad = (problem: string): Fit => ({ pieces: [], holdSeconds: 0, ok: false, problem });
  if (segs.length === 0) return bad(`scene ${id} has no EDL segments`);
  const spans: { from: number; to: number; kind: "action" | "wait"; audio: boolean }[] = [];
  for (const s of segs) {
    let from: number;
    let to: number;
    try {
      from = resolveTime(s.from, events);
      to = resolveTime(s.to, events);
    } catch (e) {
      return bad(`scene ${id}: ${(e as Error).message}`);
    }
    if (!(to > from)) return bad(`scene ${id}: segment ${JSON.stringify(s.from)} to ${JSON.stringify(s.to)} does not move forward (${from} s to ${to} s)`);
    if (from < 0 || to > events.seconds + 0.05) return bad(`scene ${id}: segment ${from} s to ${to} s is outside the ${events.seconds.toFixed(2)} s take`);
    spans.push({ from, to: Math.min(to, events.seconds), kind: s.kind, audio: s.audio === true });
  }
  const S = sceneSeconds;
  const A = spans.filter((s) => s.kind === "action").reduce((a, s) => a + s.to - s.from, 0);
  const W = spans.filter((s) => s.kind === "wait").reduce((a, s) => a + s.to - s.from, 0);

  let actionRate = 1;
  let waitRate = 1;
  let hold = 0;
  if (A > S) {
    // Rule 2: the actions alone overflow the scene.
    actionRate = A / S;
    if (actionRate > MAX_ACTION_RATE)
      return bad(`scene ${id} has ${(A / MAX_ACTION_RATE - S).toFixed(1)} s too much action footage even at ${MAX_ACTION_RATE}x: cut take time from the EDL or lengthen the paragraph`);
    if (W > 0) return bad(`scene ${id}: the actions fill the whole scene, so its waits would need more than ${MAX_WAIT_RATE}x: cut the waits or lengthen the paragraph`);
  } else if (A + W > S) {
    // Rule 3: actions at 1x, the waits absorb what is left.
    waitRate = W / (S - A);
    if (!(waitRate <= MAX_WAIT_RATE))
      return bad(`scene ${id}: its waits would play at ${Number.isFinite(waitRate) ? waitRate.toFixed(1) : "unlimited"}x, over the ${MAX_WAIT_RATE}x limit: cut wait time from the EDL or lengthen the paragraph`);
  } else {
    // Rule 4 and 5: the footage at 1x is shorter than the scene.
    if (A > 0) actionRate = Math.max(MIN_ACTION_RATE, A / (S - W));
    hold = Math.max(0, S - W - A / actionRate);
    if (hold < 1e-6) hold = 0;
    if (hold > MAX_HOLD)
      return { ...bad(`scene ${id} is ${hold.toFixed(1)} s longer than its footage: add take time to EDL or shorten the paragraph`), holdSeconds: r3(hold) };
  }

  const pieces: Piece[] = [];
  let t = 0;
  for (const s of spans) {
    const rate = s.kind === "action" ? actionRate : waitRate;
    const d = (s.to - s.from) / rate;
    pieces.push({ takeFrom: r3(s.from), takeTo: r3(s.to), rate: r3(rate), sceneFrom: r3(t), sceneTo: r3(t + d), kind: s.kind, audio: s.audio });
    t += d;
  }
  // Snap the last piece so the pieces cover [0, S - hold] exactly despite rounding.
  pieces[pieces.length - 1].sceneTo = r3(S - hold);
  return { pieces, holdSeconds: r3(hold), ok: true };
}
