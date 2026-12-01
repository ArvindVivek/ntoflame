// Smoke tests for the portable target workload (probes/nftarget.c),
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

// The worker alternates 7 ms in spin_a and 3 ms in spin_b, and each phase ends
// at a wall-clock deadline. On an idle machine share_a is 0.7000. On a busy one
// (the rest of this suite running beside it is enough) the worker is taken off
// the CPU, and a delay that runs past a deadline is charged in full to the
// phase it interrupted. Measured in WSL: 0.64 and 0.65 inside the suite, 0.62
// to 0.79 beside 24 to 96 busy loops. That drift is the real wall-clock split,
// not a fault in the workload, so the old "share_a within 0.67..0.73" check
// failed for a reason that has nothing to do with the code. The test grades
// what holds under any load instead:
//   - no phase is ever shorter than its quantum, so the totals have a floor;
//   - the shortest phase of each kind is the quantum itself (7 ms and 3 ms,
//     which is the 70:30 split) as long as one round of the run was left alone.
//     A run in which every round was delayed says nothing about the workload,
//     so it is repeated, up to 5 times.
test("spin mode splits time 70:30 between spin_a and spin_b", (t) => {
  const A_MS = 7;
  const B_MS = 3;
  let last = "";
  for (let attempt = 1; attempt <= 5; attempt++) {
    const out = run(["spin", "-t", "0.5"]);
    const m =
      /truth spin_a_ms (-?[\d.]+) spin_b_ms (-?[\d.]+) share_a (-?[\d.]+) cycles (\d+) min_a_ms (-?[\d.]+) min_b_ms (-?[\d.]+)/.exec(out);
    assert.ok(m, `no truth line in: ${out}`);
    const [a, b, share, cycles, minA, minB] = m.slice(1).map(Number) as [number, number, number, number, number, number];
    last = `attempt ${attempt}: share_a ${share}, ${cycles} cycles, min_a_ms ${minA}, min_b_ms ${minB}`;
    t.diagnostic(last);

    // These hold under any load (0.1 ms covers the rounding of the printed totals).
    assert.ok(cycles >= 1, `no full cycle in 0.5 s: ${last}`);
    assert.ok(minA >= A_MS && minB >= B_MS, `a phase ended before its deadline: ${last}`);
    assert.ok(a >= A_MS * cycles - 0.1 && b >= B_MS * cycles - 0.1, `totals below the quanta: ${last}`);
    assert.ok(Math.abs(share - a / (a + b)) < 0.001, `share_a does not match the totals: ${last}`);

    // The quanta themselves, within 2%: a 70:30 split to well under one point.
    if (minA <= A_MS * 1.02 && minB <= B_MS * 1.02) {
      return;
    }
  }
  assert.fail(`in 5 runs no round was free of scheduling delay; ${last}`);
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

// contend and contend3 print each worker's own CPU share. On a multi-core host the
// workers do not compete: each gets a whole core, the two clocks (CPU and wall) are read an
// instant apart, so a share can print as 1.0000 and the ready share as -0.0000 (found on
// the quiet-machine run, when no other load kept the cores busy). Only the shape of the line
// and the range, with that rounding allowed, are checked
// here; on one QNX CPU the shares are about 0.5 and 0.33 (evidence/accuracy/1cpu).
test("contend modes print one share per worker, each between 0 and 1", () => {
  const two = /truth contend running_1 (-?[\d.]+) running_2 (-?[\d.]+) running_both (-?[\d.]+) ready_both (-?[\d.]+)/.exec(
    run(["contend", "-t", "0.3"]),
  );
  assert.ok(two, "no truth line for contend");
  for (const x of two.slice(1).map(Number)) assert.ok(x >= -0.0001 && x <= 1.0001, `share out of range: ${x}`);
  const three =
    /truth contend3 running_1 (-?[\d.]+) running_2 (-?[\d.]+) running_3 (-?[\d.]+) running_all (-?[\d.]+) ready_all (-?[\d.]+)/.exec(
      run(["contend3", "-t", "0.3"]),
    );
  assert.ok(three, "no truth line for contend3");
  const v = three.slice(1).map(Number) as number[];
  for (const x of v) assert.ok(x >= -0.0001 && x <= 1.0001, `share out of range: ${x}`);
  assert.ok(Math.abs((v[0]! + v[1]! + v[2]!) / 3 - v[3]!) < 0.001, "running_all is not the mean of the three");
  assert.ok(Math.abs(v[3]! + v[4]! - 1) < 0.001, "running_all and ready_all do not add up to 1");
});
