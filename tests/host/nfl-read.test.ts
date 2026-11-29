import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../host/src/format.ts";
import { NflError, parseNfl } from "../../host/src/nfl-read.ts";
import { buildNfl } from "./helpers/nfl-build.ts";
import type { BuildRecord } from "./helpers/nfl-build.ts";

const BUILD_ID = "0123456789abcdef0123456789abcdef01234567";

function realisticRecords(): BuildRecord[] {
  const recs: BuildRecord[] = [
    { type: "module", m: { vaddr: 0x400000n, size: 0x2000n, fileOffset: 0x1000n, prot: 5, buildId: BUILD_ID, path: "/bin/spin" } },
    { type: "module", m: { vaddr: 0x7f0000000000n, size: 0x90000n, path: "/lib/libc.so.6" } },
    { type: "thread", tid: 1, name: "main" },
    { type: "thread", tid: 2, name: "worker" },
    { type: "server", pid: 7, name: "fs-sim" },
  ];
  for (let i = 0; i < 30; i++) {
    recs.push({
      type: "sample",
      s: {
        tNs: 2_000_000 * (i + 1),
        tid: 1 + (i % 2),
        state: i % 3 === 0 ? F.NFL_ST_RUNNING : F.NFL_ST_REPLY,
        blockedPid: i % 3 === 0 ? -1 : 7,
        blockedChid: i % 3 === 0 ? -1 : 3,
        frames: [0x401000n + BigInt(i), 0x401200n, 0x7f0000001234n],
      },
    });
  }
  recs.push({ type: "end", ticks: 30, samples: 30, dropped: 1, elapsedNs: 62_000_000, samplerCpuNs: 900_000 });
  return recs;
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof NflError, `expected NflError, got ${String(e)}`);
    return e.code;
  }
  return "none";
}

test("header fields round-trip", () => {
  const f = parseNfl(
    buildNfl({
      mode: F.NFL_MODE_CPU, pid: 4242, hz: 997, startNs: 1_700_000_000_123_456_789n, jitterPct: 15,
      ncpu: 8, flags: F.NFL_HF_SIM | F.NFL_HF_READY, seed: 0xdeadbeef,
      records: [{ type: "end", ticks: 1, samples: 0, elapsedNs: 5 }],
    }),
  );
  assert.deepEqual(f.header, {
    version: 1, mode: F.NFL_MODE_CPU, pid: 4242, hz: 997, startNs: 1_700_000_000_123_456_789n,
    jitterPct: 15, ncpu: 8, flags: F.NFL_HF_SIM | F.NFL_HF_READY, seed: 0xdeadbeef,
  });
  assert.equal(f.truncated, false);
  assert.equal(f.skippedRecords, 0);
});

test("every record type round-trips field for field", () => {
  const f = parseNfl(
    buildNfl({
      records: [
        { type: "module", m: { vaddr: 0xffff_ffff_ffff_0000n, size: 0x1234n, fileOffset: 0x56n, prot: 7, buildId: BUILD_ID, path: "/usr/lib/é.so" } },
        { type: "module", m: { vaddr: 1n, size: 2n, path: "" } },
        { type: "thread", tid: 11, name: "tést" },
        { type: "server", pid: 99, name: "fs-sim" },
        {
          type: "sample",
          s: {
            tNs: 123_456_789_012, tid: 11, state: F.NFL_ST_SEND, flags: F.NFL_SF_HELD | F.NFL_SF_REUSED,
            priority: 21, lastCpu: 3, blockedPid: 99, blockedChid: -5, frames: [0x1n, 0xffff_ffff_ffff_fffen, 0n],
          },
        },
        { type: "sample", s: { tNs: 5, tid: 12, state: F.NFL_ST_RUNNING, frames: [] } },
        { type: "end", ticks: 10, samples: 2, dropped: 3, elapsedNs: 4_000_000_000, samplerCpuNs: 777 },
      ],
    }),
  );
  assert.deepEqual(f.modules, [
    { vaddr: 0xffff_ffff_ffff_0000n, size: 0x1234n, fileOffset: 0x56n, prot: 7, buildId: BUILD_ID, path: "/usr/lib/é.so" },
    { vaddr: 1n, size: 2n, fileOffset: 0n, prot: 5, buildId: "", path: "" },
  ]);
  assert.deepEqual([...f.threads], [[11, "tést"]]);
  assert.deepEqual([...f.servers], [[99, "fs-sim"]]);
  assert.deepEqual(f.samples, [
    {
      tNs: 123_456_789_012, tid: 11, state: F.NFL_ST_SEND, flags: F.NFL_SF_HELD | F.NFL_SF_REUSED,
      priority: 21, lastCpu: 3, blockedPid: 99, blockedChid: -5, frames: [0x1n, 0xffff_ffff_ffff_fffen, 0n],
    },
    { tNs: 5, tid: 12, state: F.NFL_ST_RUNNING, flags: 0, priority: 10, lastCpu: 0, blockedPid: -1, blockedChid: -1, frames: [] },
  ]);
  assert.deepEqual(f.end, { ticks: 10, samples: 2, dropped: 3, elapsedNs: 4_000_000_000, samplerCpuNs: 777 });
  assert.equal(f.truncated, false);
});

test("later THREAD and SERVER records overwrite earlier names", () => {
  const f = parseNfl(
    buildNfl({
      records: [
        { type: "thread", tid: 1, name: "old" },
        { type: "thread", tid: 1, name: "new" },
        { type: "server", pid: 2, name: "a" },
        { type: "server", pid: 2, name: "b" },
        { type: "end", ticks: 0, samples: 0, elapsedNs: 0 },
      ],
    }),
  );
  assert.equal(f.threads.get(1), "new");
  assert.equal(f.servers.get(2), "b");
});

test("unknown record types are skipped by length and counted", () => {
  const f = parseNfl(
    buildNfl({
      records: [
        { type: "raw", recType: 99, payload: Uint8Array.from([1, 2, 3, 4, 5]) },
        { type: "thread", tid: 1, name: "main" },
        { type: "raw", recType: 0, payload: new Uint8Array(0) },
        { type: "end", ticks: 0, samples: 0, elapsedNs: 0 },
      ],
    }),
  );
  assert.equal(f.skippedRecords, 2);
  assert.equal(f.threads.get(1), "main");
  assert.equal(f.truncated, false);
});

test("error codes", () => {
  const good = buildNfl({ records: [{ type: "end", ticks: 0, samples: 0, elapsedNs: 0 }] });

  const badMagic = good.slice();
  badMagic[0] = 0x58;
  assert.equal(code(() => parseNfl(badMagic)), "BAD_MAGIC");

  assert.equal(code(() => parseNfl(good.subarray(0, 47))), "SHORT_HEADER");
  assert.equal(code(() => parseNfl(new Uint8Array(0))), "SHORT_HEADER");
  assert.equal(code(() => parseNfl(new TextEncoder().encode("NFL1"))), "SHORT_HEADER");

  assert.equal(code(() => parseNfl(buildNfl({ version: 2, records: [] }))), "BAD_VERSION");

  // Declared length shorter than the fixed part.
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_SAMPLE, payload: new Uint8Array(31) }] }))), "BAD_RECORD");
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_MODULE, payload: new Uint8Array(47) }] }))), "BAD_RECORD");
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_THREAD, payload: new Uint8Array(3) }] }))), "BAD_RECORD");
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_SERVER, payload: new Uint8Array(3) }] }))), "BAD_RECORD");
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_END, payload: new Uint8Array(47) }] }))), "BAD_RECORD");
  // A thread record with no string length field at all.
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_THREAD, payload: new Uint8Array(4) }] }))), "BAD_RECORD");

  // Frame count overruns the record: nframes = 5 but no frames present.
  const sample = new Uint8Array(32);
  new DataView(sample.buffer).setUint16(18, 5, true);
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_SAMPLE, payload: sample }] }))), "BAD_RECORD");

  // String length overruns the record.
  const thread = new Uint8Array(6);
  new DataView(thread.buffer).setUint16(4, 9, true);
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_THREAD, payload: thread }] }))), "BAD_RECORD");

  const mod = new Uint8Array(50);
  new DataView(mod.buffer).setUint16(48, 3, true);
  assert.equal(code(() => parseNfl(buildNfl({ records: [{ type: "raw", recType: F.NFL_REC_MODULE, payload: mod }] }))), "BAD_RECORD");
});

test("BAD_RECORD reports the offset of the record", () => {
  const bytes = buildNfl({
    records: [
      { type: "thread", tid: 1, name: "ab" },
      { type: "raw", recType: F.NFL_REC_END, payload: new Uint8Array(3) },
    ],
  });
  try {
    parseNfl(bytes);
    assert.fail("expected a throw");
  } catch (e) {
    assert.ok(e instanceof NflError);
    assert.equal(e.offset, F.NFL_HEADER_BYTES + 4 + 8);
  }
});

test("a missing END gives truncated true and keeps the samples", () => {
  const recs = realisticRecords().slice(0, -1);
  const f = parseNfl(buildNfl({ records: recs }));
  assert.equal(f.end, null);
  assert.equal(f.truncated, true);
  assert.equal(f.samples.length, 30);
});

test("a header-only stream is truncated, not an error", () => {
  const f = parseNfl(buildNfl({ records: [] }));
  assert.equal(f.truncated, true);
  assert.equal(f.samples.length, 0);
});

test("a partial record at the tail gives truncated true and keeps earlier records", () => {
  const full = buildNfl({ records: realisticRecords() });
  const nSamples = 30;
  for (const cut of [1, 2, 3, 5, 20, 47]) {
    const f = parseNfl(full.subarray(0, full.length - cut));
    assert.equal(f.truncated, true, `cut ${cut}`);
    assert.equal(f.end, null, `cut ${cut}`);
    assert.equal(f.samples.length, nSamples, `cut ${cut}`);
  }
  // A single stray byte after the last record is a partial prefix.
  const stray = new Uint8Array(full.length + 1);
  stray.set(full);
  const f = parseNfl(stray);
  assert.equal(f.truncated, true);
  assert.notEqual(f.end, null);
});

test("build id is lowercase hex, empty when all zero", () => {
  const f = parseNfl(
    buildNfl({
      records: [
        { type: "module", m: { vaddr: 0n, size: 1n, buildId: "ABCDEF0123456789abcdef0123456789ABCDEF01", path: "/a" } },
        { type: "module", m: { vaddr: 0n, size: 1n, buildId: "", path: "/b" } },
        { type: "end", ticks: 0, samples: 0, elapsedNs: 0 },
      ],
    }),
  );
  assert.equal(f.modules[0]!.buildId, "abcdef0123456789abcdef0123456789abcdef01");
  assert.equal(f.modules[1]!.buildId, "");
});

test("parses a Buffer view with a non-zero byteOffset", () => {
  const bytes = buildNfl({ records: realisticRecords() });
  const padded = new Uint8Array(bytes.length + 7);
  padded.set(bytes, 7);
  const f = parseNfl(padded.subarray(7));
  assert.equal(f.samples.length, 30);
  assert.equal(f.truncated, false);
});

// Seeded PRNG (mulberry32) so the fuzz runs are the same every time.
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseOrNflError(bytes: Uint8Array): void {
  try {
    parseNfl(bytes);
  } catch (e) {
    assert.ok(e instanceof NflError, `non-NflError thrown: ${String(e)}`);
  }
}

test("fuzz: 1,000 random truncations never throw anything but NflError", () => {
  const full = buildNfl({ records: realisticRecords() });
  const rnd = prng(0x4e464c31);
  for (let i = 0; i < 1000; i++) {
    parseOrNflError(full.subarray(0, Math.floor(rnd() * (full.length + 1))));
  }
});

test("fuzz: truncating after the header is never an error", () => {
  const full = buildNfl({ records: realisticRecords() });
  const rnd = prng(7);
  for (let i = 0; i < 200; i++) {
    const cut = F.NFL_HEADER_BYTES + Math.floor(rnd() * (full.length - F.NFL_HEADER_BYTES + 1));
    const f = parseNfl(full.subarray(0, cut));
    assert.equal(f.truncated || cut === full.length, true);
  }
});

test("fuzz: 1,000 random single-byte corruptions never throw anything but NflError", () => {
  const full = buildNfl({ records: realisticRecords() });
  const rnd = prng(0x5eed);
  for (let i = 0; i < 1000; i++) {
    const bad = full.slice();
    bad[Math.floor(rnd() * bad.length)] = Math.floor(rnd() * 256);
    parseOrNflError(bad);
  }
});
