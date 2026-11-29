import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as F from "../../host/src/format.ts";
import { toSpeedscope } from "../../host/src/speedscope.ts";
import type { SpeedscopeFile } from "../../host/src/speedscope.ts";
import type { FrameInfo, Profile, ProfileSample } from "../../host/src/types.ts";

const frames: FrameInfo[] = [
  { name: "main", module: "spin", kind: "func" },
  { name: "spin_a", module: "spin", kind: "func" },
  { name: "lock_wait", module: "spin", kind: "func" },
  { name: "[MUTEX: waiting for a lock]", module: "", kind: "leaf" },
  { name: "unused_fn", module: "", kind: "unresolved" },
];

function sample(i: number, tid: number, stack: number[]): ProfileSample {
  return { t: i * 2_000_000, tid, state: stack.includes(3) ? F.NFL_ST_MUTEX : F.NFL_ST_RUNNING, flags: 0, cpu: 0, stack };
}

function demo(hz = 500): Profile {
  return {
    format: "ntoflame-profile/1", source: "demo.nfl", pid: 1, mode: "wall", hz, jitterPct: 10, ncpu: 1,
    headerFlags: 0, seed: 1, threads: { "1": "main", "2": "worker" }, servers: {}, modules: [], frames,
    samples: [
      sample(0, 2, [0, 2, 3]), sample(1, 1, [0, 1]), sample(2, 1, [0, 1]),
      sample(3, 3, [0, 1]), sample(4, 2, [0, 2, 3]), sample(5, 2, [0, 1]),
    ],
    end: null, truncated: false,
  };
}

test("golden: matches the stored speedscope file", () => {
  const path = fileURLToPath(new URL("../fixtures/golden/speedscope-basic.json", import.meta.url));
  assert.deepEqual(toSpeedscope(demo()), JSON.parse(readFileSync(path, "utf8")));
});

test("structure matches every required field of the speedscope spec", () => {
  const f: SpeedscopeFile = JSON.parse(JSON.stringify(toSpeedscope(demo())));
  assert.equal(f.$schema, "https://www.speedscope.app/file-format-schema.json");
  assert.ok(Array.isArray(f.shared.frames));
  for (const fr of f.shared.frames) {
    assert.equal(typeof fr.name, "string");
    assert.ok(fr.file === undefined || typeof fr.file === "string");
    assert.deepEqual(Object.keys(fr).filter((k) => k !== "name" && k !== "file"), []);
  }
  assert.equal(typeof f.name, "string");
  assert.equal(f.exporter, "ntoflame");
  assert.equal(f.activeProfileIndex, 0);
  assert.ok(Array.isArray(f.profiles));
  for (const p of f.profiles) {
    assert.equal(p.type, "sampled");
    assert.equal(typeof p.name, "string");
    assert.equal(p.unit, "milliseconds");
    assert.equal(typeof p.startValue, "number");
    assert.equal(typeof p.endValue, "number");
    assert.ok(Array.isArray(p.samples));
    assert.ok(Array.isArray(p.weights));
    assert.equal(p.samples.length, p.weights.length);
    for (const w of p.weights) assert.equal(typeof w, "number");
    for (const stack of p.samples) {
      assert.ok(Array.isArray(stack));
      for (const idx of stack) assert.ok(Number.isInteger(idx), "frame index is an integer");
    }
  }
});

test("every frame index is in range", () => {
  const f = toSpeedscope(demo());
  for (const p of f.profiles) {
    for (const stack of p.samples) {
      for (const idx of stack) assert.ok(idx >= 0 && idx < f.shared.frames.length, `index ${idx}`);
    }
  }
});

test("file is the module name, and absent for leaves and unknown addresses", () => {
  const f = toSpeedscope(demo());
  assert.equal(f.shared.frames[0]!.file, "spin");
  assert.equal("file" in f.shared.frames[3]!, false);
  assert.equal(f.shared.frames.length, frames.length);
});

test("one profile per thread, sorted by tid, named name (tid N)", () => {
  const f = toSpeedscope(demo());
  assert.deepEqual(f.profiles.map((p) => p.name), ["main (tid 1)", "worker (tid 2)", "tid 3"]);
  assert.deepEqual(f.profiles.map((p) => p.samples.length), [2, 3, 1]);
});

test("weights are 1000/hz per sample and endValue is their sum", () => {
  for (const hz of [500, 997, 1000]) {
    const f = toSpeedscope(demo(hz));
    for (const p of f.profiles) {
      assert.equal(p.startValue, 0);
      for (const w of p.weights) assert.equal(w, 1000 / hz);
      assert.equal(p.endValue, p.weights.reduce((a, b) => a + b, 0));
    }
  }
});

test("source becomes the file name; an empty profile has no profiles", () => {
  const p = demo();
  p.samples = [];
  const f = toSpeedscope(p);
  assert.equal(f.name, "demo.nfl");
  assert.deepEqual(f.profiles, []);
});

test("output does not alias the profile's stack arrays", () => {
  const p = demo();
  const f = toSpeedscope(p);
  f.profiles[0]!.samples[0]!.push(99);
  assert.deepEqual(p.samples[1]!.stack, [0, 1]);
});
