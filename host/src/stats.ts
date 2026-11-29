// Statistics for reports and diffs: Wilson interval, seeded bootstrap, median ratio.
// Everything is deterministic for a given seed so reports and diffs can be reproduced.
import type { Estimate } from "./types.ts";

export interface BootstrapOpts {
  resamples?: number;
  seed?: number;
  level?: number; // confidence level, 0.95 by default
}

// 2000 resamples put the 2.5% and 97.5% percentiles on 50 draws each, which is steady to
// about 0.1 percentage point for the shares we report, and keeps a diff of many rows fast.
const DEFAULT_RESAMPLES = 2000;
// The tune loop (design.md section 8) asks for 10,000 resamples on its median ratio, because
// it compares a lower bound against a threshold and 15 runs per arm gives a lumpy distribution.
const DEFAULT_RATIO_RESAMPLES = 10000;
const DEFAULT_SEED = 1;
const DEFAULT_LEVEL = 0.95;

/** Wilson score interval for k successes out of n trials (default 95%). n = 0 gives 0..1. */
export function wilson(k: number, n: number, z = 1.96): Estimate {
  if (n <= 0) return { est: 0, lo: 0, hi: 1 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  // Clamp so k = 0 and k = n give exactly 0 and 1 instead of 1e-17 rounding noise.
  return { est: p, lo: Math.max(0, center - half), hi: Math.min(1, center + half) };
}

/** mulberry32: a small seeded generator, uniform in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Exact binomial draws -------------------------------------------------

// logFact[i] = ln(i!), grown on demand and shared by all draws.
let logFact: Float64Array = new Float64Array(1);

function ensureLogFact(n: number): Float64Array {
  if (logFact.length > n) return logFact;
  const next = new Float64Array(Math.max(n + 1, logFact.length * 2));
  next.set(logFact);
  for (let i = Math.max(logFact.length, 1); i < next.length; i++) next[i] = next[i - 1]! + Math.log(i);
  logFact = next;
  return logFact;
}

// Exact Binomial(n, p) draw. Small n*p uses CDF inversion; larger uses Hoermann's BTRS
// (transformed rejection, 1993), which is exact and needs about 1.2 uniforms per draw,
// so 4000 draws on n = 10,000 cost almost nothing next to counting the samples.
function binomial(n: number, p: number, rand: () => number): number {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (p > 0.5) return n - binomial(n, 1 - p, rand);
  const q = 1 - p;
  if (n * p < 10) {
    const s = p / q;
    let f = Math.pow(q, n);
    let u = rand();
    let x = 0;
    while (u > f) {
      u -= f;
      x++;
      if (x >= n) return n;
      f *= ((n - x + 1) / x) * s;
    }
    return x;
  }
  const lf = ensureLogFact(n);
  const spq = Math.sqrt(n * p * q);
  // Constants from Hoermann (1993) table; they set the squeeze and the hat function.
  const b = 1.15 + 2.53 * spq;
  const a = -0.0873 + 0.0248 * b + 0.01 * p;
  const c = n * p + 0.5;
  const vr = 0.92 - 4.2 / b;
  const alpha = (2.83 + 5.1 / b) * spq;
  const lpq = Math.log(p / q);
  const m = Math.floor((n + 1) * p);
  const h = lf[m]! + lf[n - m]!;
  for (;;) {
    const u = rand() - 0.5;
    let v = rand();
    const us = 0.5 - Math.abs(u);
    const k = Math.floor(((2 * a) / us + b) * u + c);
    if (k < 0 || k > n) continue;
    if (us >= 0.07 && v <= vr) return k;
    v = Math.log((v * alpha) / (a / (us * us) + b));
    if (v <= h - lf[k]! - lf[n - k]! + (k - m) * lpq) return k;
  }
}

function sum(xs: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i]!;
  return s;
}

// Linear-interpolated quantile of an ascending array.
function quantile(sorted: Float64Array, q: number): number {
  const pos = q * (sorted.length - 1);
  const i = Math.floor(pos);
  const frac = pos - i;
  const lo = sorted[i]!;
  const hi = sorted[Math.min(i + 1, sorted.length - 1)]!;
  return lo + (hi - lo) * frac;
}

/**
 * Bootstrap interval for mean(b) - mean(a), where a and b are 0/1 indicator arrays (one entry
 * per sample). Percentile interval.
 *
 * Method: resampling an indicator array with replacement gives a count of ones that is exactly
 * Binomial(n, k/n), so each resample draws two exact binomials instead of 2 * n indices. This
 * is the same distribution as the index bootstrap, not an approximation of it.
 * An empty array carries no information, so the answer is the widest possible range.
 */
export function bootstrapDiff(a: Uint8Array, b: Uint8Array, opts: BootstrapOpts = {}): Estimate {
  const resamples = opts.resamples ?? DEFAULT_RESAMPLES;
  const level = opts.level ?? DEFAULT_LEVEL;
  const na = a.length;
  const nb = b.length;
  if (na === 0 || nb === 0) return { est: 0, lo: -1, hi: 1 };
  const ka = sum(a);
  const kb = sum(b);
  const pa = ka / na;
  const pb = kb / nb;
  const rand = rng(opts.seed ?? DEFAULT_SEED);
  const diffs = new Float64Array(resamples);
  for (let i = 0; i < resamples; i++) {
    diffs[i] = binomial(nb, pb, rand) / nb - binomial(na, pa, rand) / na;
  }
  diffs.sort();
  const tail = (1 - level) / 2;
  return { est: pb - pa, lo: quantile(diffs, tail), hi: quantile(diffs, 1 - tail) };
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError("median of an empty list");
  const s = Float64Array.from(xs).sort();
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Bootstrap interval for median(base) / median(patched), resampling each list with replacement.
 * est is the ratio of the observed medians. A ratio above 1 means the patched runs are faster.
 */
export function bootstrapMedianRatio(
  base: readonly number[],
  patched: readonly number[],
  opts: BootstrapOpts = {},
): Estimate {
  const resamples = opts.resamples ?? DEFAULT_RATIO_RESAMPLES;
  const level = opts.level ?? DEFAULT_LEVEL;
  if (base.length === 0 || patched.length === 0) throw new RangeError("median ratio needs both lists");
  const rand = rng(opts.seed ?? DEFAULT_SEED);
  const ratios = new Float64Array(resamples);
  const bufA = new Float64Array(base.length);
  const bufB = new Float64Array(patched.length);
  const resampledMedian = (src: readonly number[], buf: Float64Array): number => {
    for (let j = 0; j < buf.length; j++) buf[j] = src[Math.floor(rand() * src.length)]!;
    buf.sort();
    const mid = buf.length >> 1;
    return buf.length % 2 === 1 ? buf[mid]! : (buf[mid - 1]! + buf[mid]!) / 2;
  };
  for (let i = 0; i < resamples; i++) {
    ratios[i] = resampledMedian(base, bufA) / resampledMedian(patched, bufB);
  }
  ratios.sort();
  const tail = (1 - level) / 2;
  return { est: median(base) / median(patched), lo: quantile(ratios, tail), hi: quantile(ratios, 1 - tail) };
}
