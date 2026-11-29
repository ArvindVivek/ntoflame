// Smoke tests for the portable day-1 target workload (probes/nftarget.c),
// built for the host by `make test`. On QNX the probe grades its samples
// against what this program reports, so its ground truth must hold here too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../../build/nftarget", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nftarget-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

function run(args: string[]): string {
  return execFileSync(bin, args, {
    encoding: "utf8",
    timeout: 10_000,
    stdio: ["ignore", "pipe", "pipe"], // stderr lands in the thrown error, not the log
  });
}

test("spin mode splits time 70:30 between spin_a and spin_b", () => {
  const out = run(["spin", "-t", "0.5"]);
  const m = /truth spin_a_ms ([\d.]+) spin_b_ms ([\d.]+) share_a ([\d.]+)/.exec(out);
  assert.ok(m, `no truth line in: ${out}`);
  const share = Number(m[3]);
  // The worker alternates 7 ms in spin_a and 3 ms in spin_b; the measured
  // split may drift a little with scheduling, never by more than 3 points.
  assert.ok(share >= 0.67 && share <= 0.73, `share_a ${share} outside 0.67..0.73`);
});

test("info file lists the pid, the worker thread and ordered function ranges", () => {
  const info = join(scratch, "spin.info");
  run(["spin", "-t", "0.1", "-o", info]);
  const text = readFileSync(info, "utf8");
  assert.match(text, /^pid \d+$/m);
  assert.match(text, /^mode spin$/m);
  assert.match(text, /^thread \d+ 0$/m);
  assert.match(text, /^var g_phase 0x[0-9a-f]+$/m);
  const names = [...text.matchAll(/^range (\w+) 0x([0-9a-f]+) 0x([0-9a-f]+)$/gm)];
  assert.deepEqual(
    names.map((r) => r[1]),
    ["spin_a", "spin_b", "libc_work", "client_call", "fsync_work", "worker_main"],
  );
  for (const r of names) {
    assert.ok(BigInt(`0x${r[2]}`) < BigInt(`0x${r[3]}`), `range ${r[1]} is empty`);
  }
  assert.match(text, /^ranges_ordered 1$/m, "rebuild with source-order flags");
});

test("libc, fsync and sleep modes run and exit cleanly", () => {
  const data = join(scratch, "fsync.dat");
  for (const args of [["libc"], ["fsync", "-f", data], ["sleep"]]) {
    const out = run([...args, "-t", "0.2"]);
    assert.match(out, new RegExp(`mode ${args[0]}`));
  }
});

test("unknown mode prints usage and fails", () => {
  assert.throws(() => run(["bogus"]), /usage: nftarget/);
});
