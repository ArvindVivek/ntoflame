// The C writer (target/src/nfl_writer.c) and the TypeScript reader checked
// against each other: build/nflwrite writes known values, parseNfl reads them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as F from "../../host/src/format.ts";
import { parseNfl } from "../../host/src/nfl-read.ts";
import { simDefines } from "./helpers/sim-elf.ts";
import { buildTool, readSim, tempDir } from "./helpers/sim-run.ts";

test("every field written by the C encoder reads back in TypeScript", () => {
  const out = join(tempDir("rt"), "w.nfl");
  execFileSync(buildTool("nflwrite"), [out]);
  const f = parseNfl(readFileSync(out));

  assert.deepEqual(f.header, {
    version: F.NFL_VERSION,
    mode: F.NFL_MODE_CPU,
    pid: 0xfffffffe,
    hz: 499,
    startNs: 0x0123456789abcdefn,
    jitterPct: 10,
    ncpu: 2,
    flags: F.NFL_HF_HOLD_AUTO | F.NFL_HF_READY | F.NFL_HF_SIM,
    seed: 0xdeadbeef,
  });
  assert.deepEqual(f.modules, [
    {
      vaddr: 0x7f0000001000n,
      size: 0xf000n,
      fileOffset: 0x1000n,
      prot: 5,
      buildId: "a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3",
      path: "/usr/lib/libc.so.6",
    },
  ]);
  assert.equal(f.threads.get(3), "wörker");
  assert.equal(f.threads.get(4), "x".repeat(1024), "names past NFL_STR_MAX are cut, not rejected");
  assert.equal(f.servers.get(7), "devb-eide");
  assert.deepEqual(f.samples, [
    {
      tNs: 0x123456789ab,
      tid: 3,
      state: F.NFL_ST_REPLY,
      flags: F.NFL_SF_HELD | F.NFL_SF_BRIDGED,
      priority: 63,
      lastCpu: 1,
      blockedPid: 7,
      blockedChid: -2,
      frames: [0x7f0000001234n, 0x401105n, 0xfedcba9876543210n],
    },
    {
      tNs: 0x123456789ab,
      tid: 4,
      state: F.NFL_ST_RUNNING,
      flags: F.NFL_SF_IPINVAL,
      priority: 63,
      lastCpu: 1,
      blockedPid: -1,
      blockedChid: -1,
      frames: [],
    },
  ]);
  assert.deepEqual(f.end, { ticks: 1000, samples: 2, dropped: 5, elapsedNs: 2004000000, samplerCpuNs: 12345678 });
  assert.equal(f.truncated, false);
  assert.equal(f.skippedRecords, 0);
});

test("a whole simulated recording parses and its END totals match the stream", () => {
  const f = parseNfl(readSim(["-s", "mixed", "-n", "1000"]));
  const d = simDefines();
  assert.equal(f.truncated, false);
  assert.equal(f.header.pid, Number(d.num("NFL_SIM_PID")));
  assert.ok((f.header.flags & F.NFL_HF_SIM) !== 0, "nfsim marks its recordings as simulated");
  assert.equal(f.end?.samples, f.samples.length);
  assert.deepEqual(
    f.modules.map((m) => [m.path, m.vaddr, m.fileOffset, m.buildId]),
    [
      [d.str("NFL_SIM_EXE_PATH"), d.num("NFL_SIM_EXE_VADDR"), d.num("NFL_SIM_EXE_OFFSET"), d.str("NFL_SIM_EXE_BUILD_ID")],
      [d.str("NFL_SIM_LIBC_PATH"), d.num("NFL_SIM_LIBC_VADDR"), d.num("NFL_SIM_LIBC_OFFSET"), d.str("NFL_SIM_LIBC_BUILD_ID")],
    ],
  );
  for (let i = 1; i < f.samples.length; i++) {
    assert.ok((f.samples[i]?.tNs ?? 0) >= (f.samples[i - 1]?.tNs ?? 0), "sample times never go backward");
  }
});

test("the simulator is deterministic: same options, same bytes", () => {
  const a = readSim(["-s", "reply", "-n", "500", "--seed", "9"]);
  const b = readSim(["-s", "reply", "-n", "500", "--seed", "9"]);
  const c = readSim(["-s", "reply", "-n", "500", "--seed", "10"]);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});
