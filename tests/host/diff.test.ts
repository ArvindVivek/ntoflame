import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { diff, renderDiffText } from "../../host/src/diff.ts";
import { buildProfile, repeat } from "./helpers/profile-build.ts";

const goldenDir = fileURLToPath(new URL("../fixtures/golden/", import.meta.url));

// Compares against tests/fixtures/golden/<name>. Run with UPDATE_GOLDEN=1 to rewrite, then review the diff.
function golden(name: string, actual: string): void {
  const path = goldenDir + name;
  if (process.env["UPDATE_GOLDEN"] === "1") {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(path, actual);
  }
  assert.equal(actual, readFileSync(path, "utf8"), `${name} differs from the golden file`);
}

const W = ["main", "worker_main"];

// 1000 samples: 20% in helper (unchanged), the rest split 70:30 between spin_a and spin_b.
function before() {
  return buildProfile(
    [
      ...repeat(200, ["main", "init", "helper"]),
      ...repeat(560, [...W, "spin_a"]),
      ...repeat(235, [...W, "spin_b"]),
      ...repeat(5, [...W, "rare_fn"]), // 0.5%: under the 1% floor in both runs
    ],
    { source: "before.nfl" },
  );
}

// Same size, same helper share, split moved to 50:50, and a new function at 2%.
function after() {
  return buildProfile(
    [
      ...repeat(200, ["main", "init", "helper"]),
      ...repeat(390, [...W, "spin_a"]),
      ...repeat(390, [...W, "spin_b"]),
      ...repeat(20, [...W, "new_fn"]),
    ],
    { source: "after.nfl" },
  );
}

test("diff flags the planted 70:30 to 50:50 shift and leaves unchanged functions alone", () => {
  const d = diff(before(), after());
  const row = (name: string) => d.rows.find((r) => r.name === name);
  const a = row("spin_a")!;
  const b = row("spin_b")!;
  assert.equal(a.significant, true);
  assert.equal(b.significant, true);
  assert.ok(a.change.hi < 0, "spin_a share fell");
  assert.ok(b.change.lo > 0, "spin_b share rose");
  assert.equal(a.before, 0.56);
  assert.equal(a.after, 0.39);
  assert.ok(Math.abs(a.change.est - -0.17) < 1e-12);

  assert.equal(row("helper")!.significant, false, "same share in both runs");
  assert.ok(row("helper")!.change.lo < 0 && row("helper")!.change.hi > 0);
  assert.equal(row("main")!.significant, false);
  assert.equal(row("worker_main")!.significant, false, "80% in before, 80% in after");
});

test("diff lists functions at or above the minimum share in either run only", () => {
  const d = diff(before(), after());
  assert.equal(d.rows.find((r) => r.name === "rare_fn"), undefined, "0.5% in one run and absent in the other");
  const n = d.rows.find((r) => r.name === "new_fn")!;
  assert.equal(n.before, 0);
  assert.equal(n.after, 0.02);
  assert.equal(n.significant, true, "a function that appears at 2% is a clear change");

  const lenient = diff(before(), after(), { minShare: 0.001 });
  assert.ok(lenient.rows.some((r) => r.name === "rare_fn"));
  assert.equal(diff(before(), after(), { minShare: 0.5 }).rows.every((r) => r.before >= 0.5 || r.after >= 0.5), true);
});

test("diff rows are sorted significant first, then by size of change, then name", () => {
  const d = diff(before(), after());
  const sigFlags = d.rows.map((r) => r.significant);
  assert.deepEqual(sigFlags, [...sigFlags].sort((x, y) => Number(y) - Number(x)));
  for (let i = 1; i < d.rows.length; i++) {
    const p = d.rows[i - 1]!;
    const q = d.rows[i]!;
    if (p.significant === q.significant) {
      const dp = Math.abs(p.change.est);
      const dq = Math.abs(q.change.est);
      assert.ok(dp > dq || (dp === dq && p.name <= q.name), `row ${i} out of order`);
    }
  }
  assert.deepEqual(d.rows.slice(0, 3).map((r) => r.name), ["spin_a", "spin_b", "new_fn"]);
});

test("diff is identical for the same seed and differs in intervals for another", () => {
  const one = diff(before(), after(), { seed: 9 });
  const two = diff(before(), after(), { seed: 9 });
  assert.deepEqual(one, two);
  assert.equal(renderDiffText(one), renderDiffText(two));
  const other = diff(before(), after(), { seed: 10 });
  assert.notDeepEqual(one.rows.map((r) => r.change), other.rows.map((r) => r.change));
  assert.equal(one.seed, 9);
  assert.equal(one.resamples, 2000);
  assert.equal(one.samplesA, 1000);
  assert.equal(one.a, "before.nfl");
  assert.equal(one.b, "after.nfl");
});

test("diff of a profile against itself flags nothing", () => {
  const d = diff(before(), before());
  assert.ok(d.rows.length > 0);
  assert.ok(d.rows.every((r) => !r.significant && r.change.est === 0));
});

test("diff counts recursion once and ignores leaf labels", () => {
  const a = buildProfile(repeat(100, ["main", "f", "f", "f", "[SEM: waiting on a semaphore]"]), { source: "a" });
  const b = buildProfile(repeat(100, ["main", "f", "[SEM: waiting on a semaphore]"]), { source: "b" });
  const d = diff(a, b);
  assert.deepEqual(d.rows.map((r) => r.name).sort(), ["f", "main"]);
  assert.ok(d.rows.every((r) => r.before === 1 && r.after === 1));
});

test("diff handles empty profiles", () => {
  const empty = buildProfile([], { source: "empty" });
  const d = diff(empty, empty);
  assert.deepEqual(d.rows, []);
  assert.match(renderDiffText(d), /nothing to compare/);
});

test("text diff matches the golden file for a planted shift", () => {
  golden("diff-shift.txt", renderDiffText(diff(before(), after())));
});

test("text diff matches the golden file for identical runs", () => {
  const a = buildProfile([...repeat(60, ["main", "work"]), ...repeat(40, ["main", "idle"])], { source: "run1.nfl" });
  const b = buildProfile([...repeat(60, ["main", "work"]), ...repeat(40, ["main", "idle"])], { source: "run2.nfl" });
  golden("diff-identical.txt", renderDiffText(diff(a, b)));
});

test("text diff fits in 100 columns", () => {
  for (const line of renderDiffText(diff(before(), after())).split("\n")) {
    assert.ok(line.length <= 100, `line is ${line.length} columns: ${line}`);
  }
});
