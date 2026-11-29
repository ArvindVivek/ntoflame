import { test } from "node:test";
import assert from "node:assert/strict";
import { bootstrapDiff, bootstrapMedianRatio, median, rng, wilson } from "../../host/src/stats.ts";

function close(actual: number, expected: number, tol: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: got ${actual}, expected ${expected} +/- ${tol}`);
}

// 0/1 indicator array with `ones` ones out of `n`, spread evenly so the order is irrelevant.
function indicators(n: number, ones: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < ones; i++) out[i] = 1;
  return out;
}

// ---- wilson -----------------------------------------------------------------

test("wilson matches published 95% values to 4 decimals", () => {
  // 81/263: Newcombe (1998), "Two-sided confidence intervals for the single proportion:
  // comparison of seven methods", Statistics in Medicine 17:857-872, Table I, Wilson method:
  // 0.2553 to 0.3662. The 0/10 and 5/10 rows are the Wilson (1927) closed form, checked by hand:
  // 0 to 0.2775 and 0.2366 to 0.7634.
  const cases: Array<[number, number, number, number]> = [
    [0, 10, 0, 0.2775],
    [5, 10, 0.2366, 0.7634],
    [81, 263, 0.2553, 0.3662],
  ];
  for (const [k, n, lo, hi] of cases) {
    const w = wilson(k, n);
    assert.equal(w.est, k / n);
    assert.equal(w.lo.toFixed(4), lo.toFixed(4), `lo for ${k}/${n}`);
    assert.equal(w.hi.toFixed(4), hi.toFixed(4), `hi for ${k}/${n}`);
  }
});

test("wilson edge cases stay inside 0..1", () => {
  assert.deepEqual(wilson(0, 0), { est: 0, lo: 0, hi: 1 });
  assert.equal(wilson(0, 50).lo, 0);
  assert.equal(wilson(50, 50).hi, 1);
});

// ---- rng ----------------------------------------------------------------------

test("rng is deterministic per seed and uniform in [0,1)", () => {
  const a = rng(42);
  const b = rng(42);
  const c = rng(43);
  const sa: number[] = [];
  const sb: number[] = [];
  const sc: number[] = [];
  for (let i = 0; i < 1000; i++) {
    sa.push(a());
    sb.push(b());
    sc.push(c());
  }
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, sc);
  assert.ok(sa.every((x) => x >= 0 && x < 1));
  close(sa.reduce((s, x) => s + x, 0) / sa.length, 0.5, 0.03, "mean of 1000 draws");
});

test("rng first output for seed 1 stays pinned", () => {
  // Regression pin: changing the generator would silently change every saved diff.
  const r = rng(1);
  assert.equal(Math.round(r() * 4294967296), 2693262067);
});

// ---- bootstrapDiff --------------------------------------------------------------

test("bootstrapDiff is deterministic per seed and differs across seeds", () => {
  const a = indicators(500, 150);
  const b = indicators(500, 250);
  const one = bootstrapDiff(a, b, { seed: 7 });
  const two = bootstrapDiff(a, b, { seed: 7 });
  const other = bootstrapDiff(a, b, { seed: 8 });
  assert.deepEqual(one, two);
  assert.notDeepEqual(one, other);
});

test("bootstrapDiff of identical inputs contains zero", () => {
  const a = indicators(1000, 300);
  const d = bootstrapDiff(a, a.slice());
  assert.equal(d.est, 0);
  assert.ok(d.lo < 0 && d.hi > 0, `expected zero inside (${d.lo}, ${d.hi})`);
});

test("bootstrapDiff of a clear shift excludes zero", () => {
  const d = bootstrapDiff(indicators(1000, 300), indicators(1000, 500));
  close(d.est, 0.2, 1e-12, "est");
  assert.ok(d.lo > 0, `lower bound ${d.lo} should be above zero`);
  assert.ok(d.lo < 0.2 && d.hi > 0.2);
});

test("bootstrapDiff interval width matches the analytic standard error", () => {
  // Large arrays use the BTRS sampler; n = 15 uses inversion. Both should reproduce
  // 1.96 * sqrt(pa(1-pa)/na + pb(1-pb)/nb) within a few percent (bootstrap noise).
  for (const [n, ka, kb] of [[10000, 3000, 5000], [15, 5, 9]] as const) {
    const d = bootstrapDiff(indicators(n, ka), indicators(n, kb), { resamples: 20000, seed: 3 });
    const pa = ka / n;
    const pb = kb / n;
    const half = 1.96 * Math.sqrt((pa * (1 - pa)) / n + (pb * (1 - pb)) / n);
    close((d.hi - d.lo) / 2, half, half * 0.05, `half width for n=${n}`);
    close((d.hi + d.lo) / 2, pb - pa, half * 0.1, `center for n=${n}`);
  }
});

test("bootstrapDiff handles all-zero, all-one and empty arrays", () => {
  const zeros = indicators(100, 0);
  const ones = indicators(100, 100);
  assert.deepEqual(bootstrapDiff(zeros, zeros), { est: 0, lo: 0, hi: 0 });
  assert.deepEqual(bootstrapDiff(zeros, ones), { est: 1, lo: 1, hi: 1 });
  assert.deepEqual(bootstrapDiff(new Uint8Array(0), ones), { est: 0, lo: -1, hi: 1 });
});

test("bootstrapDiff on two 10,000-sample arrays with 2000 resamples takes under 50 ms", () => {
  const a = indicators(10000, 3000);
  const b = indicators(10000, 5000);
  bootstrapDiff(a, b); // warm up the JIT and the log-factorial table
  const t0 = performance.now();
  bootstrapDiff(a, b, { resamples: 2000, seed: 5 });
  const ms = performance.now() - t0;
  console.log(`bootstrapDiff 10k x 10k, 2000 resamples: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 50, `took ${ms.toFixed(1)} ms`);
});

// ---- median and median ratio ------------------------------------------------------

test("median handles odd, even, unsorted and single-item lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([7]), 7);
  assert.throws(() => median([]), RangeError);
});

test("median does not reorder its input", () => {
  const xs = [3, 1, 2];
  median(xs);
  assert.deepEqual(xs, [3, 1, 2]);
});

test("bootstrapMedianRatio estimates base/patched and is deterministic", () => {
  const base = [100, 102, 98, 101, 99, 103, 97, 100, 101, 99, 102, 98, 100, 101, 99];
  const patched = base.map((x) => x / 1.25);
  const r = bootstrapMedianRatio(base, patched, { seed: 11 });
  close(r.est, 1.25, 1e-9, "est");
  assert.ok(r.lo > 1.15 && r.hi < 1.35, `interval (${r.lo}, ${r.hi}) should surround 1.25 tightly`);
  assert.deepEqual(r, bootstrapMedianRatio(base, patched, { seed: 11 }));
});

test("bootstrapMedianRatio of identical runs spans 1", () => {
  const xs = [10, 12, 9, 11, 10, 13, 8, 10, 11, 12, 9, 10, 11, 10, 12];
  const r = bootstrapMedianRatio(xs, xs);
  assert.equal(r.est, 1);
  assert.ok(r.lo < 1 && r.hi > 1);
});

test("bootstrapMedianRatio rejects empty lists", () => {
  assert.throws(() => bootstrapMedianRatio([], [1]), RangeError);
});
