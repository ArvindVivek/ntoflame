// M3.1: the real C sampler against the simulated target, through the whole
// host pipeline (read, symbolize, report). The scripts in sim_scenarios.c are
// the ground truth: spin is a 70:30 split between spin_a and spin_b.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fold } from "../../host/src/fold.ts";
import { parseNfl } from "../../host/src/nfl-read.ts";
import { report } from "../../host/src/report.ts";
import { buildProfile } from "../../host/src/symbolize.ts";
import type { Profile } from "../../host/src/types.ts";
import { recordSim, simBinDir } from "./helpers/sim-run.ts";

function profileOf(args: string[]): Profile {
  const path = recordSim(args);
  return buildProfile(parseNfl(readFileSync(path)), { source: "sim.nfl", binDirs: [simBinDir()] });
}

const row = (p: Profile, name: string) => report(p, { top: 50 }).topTotal.find((r) => r.name === name);

test("spin in cpu mode: spin_a is 70% of samples, plus or minus 1 point", () => {
  // 5,000 ticks keeps the 95% range near plus or minus 1.3 points.
  const p = profileOf(["-s", "spin", "--mode", "cpu", "-n", "5000"]);
  assert.ok(p.modules.every((m) => m.status === "ok"), "both sim modules resolve with matching build ids");
  const a = row(p, "spin_a");
  const b = row(p, "spin_b");
  assert.ok(a !== undefined && b !== undefined);
  assert.ok(Math.abs(a.totalShare.est - 0.7) <= 0.01, `spin_a share ${a.totalShare.est}`);
  assert.ok(a.totalShare.lo <= 0.7 && 0.7 <= a.totalShare.hi, "the 95% range covers the true share");
  assert.ok(Math.abs(a.totalShare.est + b.totalShare.est - 1) < 1e-9, "the worker is always in spin_a or spin_b");
  assert.equal(a.module, "nftarget");
});

test("spin in wall mode also shows the JOIN-blocked main thread", () => {
  const p = profileOf(["-s", "spin", "-n", "2000"]);
  const lines = fold(p).split("\n");
  assert.ok(lines.some((l) => l.startsWith("_start;main;pthread_join;[JOIN")), lines.slice(0, 6).join("\n"));
  const a = row(p, "spin_a");
  assert.ok(a !== undefined && Math.abs(a.totalShare.est - 0.35) <= 0.02, "half the samples are the worker's");
});

test("fsync: the wait leaf names the filesystem server under the call that sent the message", () => {
  const p = profileOf(["-s", "fsync", "-n", "2000"]);
  const r = report(p);
  const w = r.waits[0];
  assert.ok(w !== undefined);
  assert.equal(w.label, "[REPLY: waiting on fs-sim]");
  assert.equal(w.caller, "fsync");
  assert.ok(fold(p).includes("fsync_work;fsync;[REPLY: waiting on fs-sim] "));
});

test("libc: a frameless leaf is bridged so its caller is not lost", () => {
  const p = profileOf(["-s", "libc", "-n", "2000"]);
  const write = row(p, "write");
  assert.ok(write !== undefined, "write appears");
  const folded = fold(p);
  assert.ok(/libc_work;write \d+/.test(folded) || /libc_work;write;/.test(folded), folded);
  const unbridged = buildProfile(parseNfl(readFileSync(recordSim(["-s", "libc", "-n", "2000", "--no-bridge"]))), {
    source: "nb.nfl",
    binDirs: [simBinDir()],
  });
  assert.ok(!/libc_work;write/.test(fold(unbridged)), "without the bridge the caller is skipped");
});
