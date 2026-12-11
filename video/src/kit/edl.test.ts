// Pins each fitting rule of edl.ts. Run: npm test (node --test; on Node older than 22.18 the script passes
// --experimental-strip-types so Node strips the types itself).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSegments, resolveTime } from "./edl.ts";
import type { Piece, Segment, TakeEvents } from "./edl.ts";

const take: TakeEvents = {
  take: "take.mp4",
  width: 2880,
  height: 1800,
  seconds: 120,
  events: [
    { t: 3.5, kind: "mark", id: "ai-start", label: "Ask" },
    { t: 9.25, kind: "mark", id: "ai-done", box: [10, 20, 300, 100] },
    { t: 4, kind: "click", x: 100, y: 200 },
  ],
};
const A = (from: number | string, to: number | string): Segment => ({ from, to, kind: "action" });
const Wt = (from: number | string, to: number | string): Segment => ({ from, to, kind: "wait" });
const close = (a: number, b: number, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

function contiguous(pieces: Piece[], end: number) {
  close(pieces[0].sceneFrom, 0);
  for (let i = 1; i < pieces.length; i++) close(pieces[i].sceneFrom, pieces[i - 1].sceneTo);
  close(pieces[pieces.length - 1].sceneTo, end);
}

test("actions and waits that fit exactly play at 1x", () => {
  const f = fitSegments([A(0, 4), Wt(4, 7), A(7, 10)], 10, take);
  assert.equal(f.ok, true);
  assert.deepEqual(f.pieces.map((p) => p.rate), [1, 1, 1]);
  assert.equal(f.holdSeconds, 0);
  contiguous(f.pieces, 10);
});

test("waits are squeezed to fill the time the actions leave", () => {
  const f = fitSegments([A(0, 4), Wt(4, 34), A(34, 37)], 10, take);
  assert.equal(f.ok, true);
  assert.equal(f.pieces[0].rate, 1);
  assert.equal(f.pieces[2].rate, 1);
  close(f.pieces[1].rate, 10); // 30 s of waiting in the 3 s left
  contiguous(f.pieces, 10);
});

test("actions over the scene speed up, but never past 1.15x", () => {
  const ok = fitSegments([A(0, 11)], 10, take);
  assert.equal(ok.ok, true);
  close(ok.pieces[0].rate, 1.1);
  contiguous(ok.pieces, 10);
  const over = fitSegments([A(0, 13)], 10, take, "p2");
  assert.equal(over.ok, false);
  assert.match(over.problem!, /p2 has 1\.3 s too much action footage/);
});

test("waits that would need more than 12x fail", () => {
  const f = fitSegments([A(0, 8), Wt(8, 40)], 10, take, "p4");
  assert.equal(f.ok, false);
  assert.match(f.problem!, /12x/);
});

test("short footage slows the actions, but not below 0.9x", () => {
  const f = fitSegments([A(0, 9), Wt(9, 10)], 10.5, take);
  assert.equal(f.ok, true);
  close(f.pieces[0].rate, 9 / 9.5);
  assert.equal(f.pieces[1].rate, 1);
  assert.equal(f.holdSeconds, 0);
  contiguous(f.pieces, 10.5);
});

test("time left after the 0.9x slow-down becomes a hold on the last frame", () => {
  const f = fitSegments([A(0, 9)], 11, take);
  assert.equal(f.ok, true);
  close(f.pieces[0].rate, 0.9);
  close(f.holdSeconds, 1);
  contiguous(f.pieces, 10);
});

test("a hold over 1.5 s fails with the fix in the message", () => {
  const f = fitSegments([A(0, 5)], 10, take, "p3");
  assert.equal(f.ok, false);
  assert.equal(f.problem, "scene p3 is 4.4 s longer than its footage: add take time to EDL or shorten the paragraph");
});

test("mark ids resolve to their take times", () => {
  assert.equal(resolveTime("ai-done", take), 9.25);
  assert.equal(resolveTime(2.5, take), 2.5);
  const f = fitSegments([A(0, "ai-start"), Wt("ai-start", "ai-done")], 3.5 + 1, take);
  assert.equal(f.ok, true);
  assert.equal(f.pieces[1].takeFrom, 3.5);
  assert.equal(f.pieces[1].takeTo, 9.25);
  close(f.pieces[1].rate, 5.75);
});

test("an unknown mark id throws a clear error", () => {
  assert.throws(() => resolveTime("nope", take), /unknown mark "nope".*ai-start, ai-done/);
  const f = fitSegments([A(0, "nope")], 5, take, "p2");
  assert.equal(f.ok, false);
  assert.match(f.problem!, /scene p2: unknown mark "nope"/);
});
