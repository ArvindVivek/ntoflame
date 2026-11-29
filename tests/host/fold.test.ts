import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as F from "../../host/src/format.ts";
import { fold } from "../../host/src/fold.ts";
import type { FrameInfo, Profile, ProfileSample } from "../../host/src/types.ts";

function golden(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/golden/${name}`, import.meta.url)), "utf8");
}

function profileOf(frames: FrameInfo[], samples: Array<{ tid: number; state: number; stack: number[] }>, threads: Record<string, string> = {}): Profile {
  return {
    format: "ntoflame-profile/1", source: "t.nfl", pid: 1, mode: "wall", hz: 500, jitterPct: 10, ncpu: 1,
    headerFlags: 0, seed: 1, threads, servers: {}, modules: [], frames,
    samples: samples.map((s, i): ProfileSample => ({ t: i * 2_000_000, tid: s.tid, state: s.state, flags: 0, cpu: 0, stack: s.stack })),
    end: null, truncated: false,
  };
}

const fn = (name: string): FrameInfo => ({ name, module: "spin", kind: "func" });
const leaf = (name: string): FrameInfo => ({ name, module: "", kind: "leaf" });

// 0 main, 1 run_test, 2 spin_a, 3 read_file, 4 REPLY leaf, 5 lock_wait, 6 MUTEX leaf
const frames = [
  fn("main"), fn("run_test"), fn("spin_a"), fn("read_file"),
  leaf("[REPLY: waiting on fs-sim]"), fn("lock_wait"), leaf("[MUTEX: waiting for a lock]"),
];
const RUN = F.NFL_ST_RUNNING;
const mixed = profileOf(
  frames,
  [
    { tid: 1, state: RUN, stack: [0, 1, 2] },
    { tid: 1, state: F.NFL_ST_REPLY, stack: [0, 1, 3, 4] },
    { tid: 2, state: F.NFL_ST_MUTEX, stack: [0, 1, 5, 6] },
    { tid: 1, state: RUN, stack: [0, 1, 2] },
    { tid: 1, state: RUN, stack: [0, 1, 2] },
    { tid: 2, state: F.NFL_ST_MUTEX, stack: [0, 1, 5, 6] },
    { tid: 1, state: F.NFL_ST_REPLY, stack: [0, 1, 3, 4] },
    { tid: 3, state: RUN, stack: [0, 1, 2] },
  ],
  { "1": "main", "2": "worker" },
);

test("golden: RUNNING, REPLY and MUTEX samples fold to the expected text", () => {
  assert.equal(fold(mixed), golden("fold-basic.txt"));
});

test("the REPLY leaf names the server", () => {
  assert.match(fold(mixed), /read_file;\[REPLY: waiting on fs-sim\] 2\n/);
});

test("golden: perThread roots each stack at the thread", () => {
  assert.equal(fold(mixed, { perThread: true }), golden("fold-per-thread.txt"));
});

test("perThread: false is the same as no options", () => {
  assert.equal(fold(mixed, { perThread: false }), fold(mixed));
});

test("an empty profile folds to an empty string", () => {
  assert.equal(fold(profileOf([], [])), "");
  assert.equal(fold(profileOf([], []), { perThread: true }), "");
});

test("semicolons and newlines in names are replaced", () => {
  const p = profileOf([fn("a;b"), fn("c\nd"), fn("e\r\nf"), fn("g\rh")], [{ tid: 5, state: RUN, stack: [0, 1, 2, 3] }], { "5": "w;1\n" });
  assert.equal(fold(p), "a:b;c d;e f;g h 1\n");
  assert.equal(fold(p, { perThread: true }), "w:1  (tid 5);a:b;c d;e f;g h 1\n");
});

test("sort is count descending, then text ascending", () => {
  const p = profileOf(
    [fn("b"), fn("a"), fn("c"), fn("Z")],
    [
      { tid: 1, state: RUN, stack: [0] }, // b x1
      { tid: 1, state: RUN, stack: [1] }, // a x3
      { tid: 1, state: RUN, stack: [1] },
      { tid: 1, state: RUN, stack: [1] },
      { tid: 1, state: RUN, stack: [2] }, // c x1
      { tid: 1, state: RUN, stack: [3] }, // Z x1
      { tid: 1, state: RUN, stack: [0] }, // b now x2
    ],
  );
  assert.equal(fold(p), "a 3\nb 2\nZ 1\nc 1\n");
});

test("identical stacks on different frame indices still merge by name", () => {
  const p = profileOf(
    [fn("x"), { name: "x", module: "other", kind: "func" }],
    [{ tid: 1, state: RUN, stack: [0] }, { tid: 1, state: RUN, stack: [1] }],
  );
  assert.equal(fold(p), "x 2\n");
});

test("every line ends with a newline and counts add up to the sample count", () => {
  const out = fold(mixed);
  assert.ok(out.endsWith("\n"));
  const total = out.trimEnd().split("\n").reduce((n, line) => n + Number(line.slice(line.lastIndexOf(" ") + 1)), 0);
  assert.equal(total, mixed.samples.length);
});

test("a sample with no frames is dropped, or becomes the bare thread root with perThread", () => {
  const p = profileOf([fn("a")], [{ tid: 1, state: RUN, stack: [] }, { tid: 1, state: RUN, stack: [0] }], { "1": "m" });
  assert.equal(fold(p), "a 1\n");
  assert.equal(fold(p, { perThread: true }), "m (tid 1) 1\nm (tid 1);a 1\n");
});
