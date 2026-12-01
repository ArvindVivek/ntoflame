// Symbolizer: module search, build-id checks, load-bias math, the a - 1 rule
// for return addresses, leaf labels and the Profile shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { buildProfile, leafLabel, SymbolizeError } from "../../host/src/symbolize.ts";
import type { SymbolizeOptions } from "../../host/src/symbolize.ts";
import { ElfError, parseElf } from "../../host/src/elf.ts";
import * as F from "../../host/src/format.ts";
import type { ModuleRec, NflFile, Profile, SampleRec } from "../../host/src/types.ts";
import { buildElf } from "./helpers/elf-build.ts";

// Mirrors target/include/nfl_sim.h.
const EXE_ID = "1111111111111111111111111111111111111111";
const LIBC_ID = "2222222222222222222222222222222222222222";
const EXE_NAMES = ["_start", "main", "worker_main", "spin_a", "spin_b", "client_call", "libc_work", "fsync_work", "server_main"];
const LIBC_NAMES = ["__sim_thread_start", "MsgSend", "MsgReceive", "pthread_mutex_lock", "write", "fsync", "pthread_join"];
const FN = (i: number): bigint => 0x401000n + BigInt(i) * 0x100n;
const LIBC_FN = (i: number): bigint => 0x7f0000001000n + BigInt(i) * 0x100n;

const simExeElf = (buildId = EXE_ID): Uint8Array =>
  buildElf({
    type: "exec",
    loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x10000n }],
    symbols: EXE_NAMES.map((name, i) => ({ name, addr: FN(i), size: 0x100n })),
    buildId,
  });
const simLibcElf = (buildId = LIBC_ID): Uint8Array =>
  buildElf({
    type: "dyn",
    loads: [{ vaddr: 0x1000n, offset: 0x1000n, size: 0xf000n }],
    symbols: LIBC_NAMES.map((name, i) => ({ name, addr: 0x1000n + BigInt(i) * 0x100n, size: 0x100n })),
    buildId,
    withDynsym: true,
  });

const EXE_MOD: ModuleRec = { vaddr: 0x400000n, size: 0x10000n, fileOffset: 0n, prot: 5, buildId: EXE_ID, path: "/sim/bin/nftarget" };
const LIBC_MOD: ModuleRec = { vaddr: 0x7f0000001000n, size: 0xf000n, fileOffset: 0x1000n, prot: 5, buildId: LIBC_ID, path: "/sim/lib/libc.so.6" };

function sample(frames: bigint[], state: number = F.NFL_ST_RUNNING, extra: Partial<SampleRec> = {}): SampleRec {
  return { tNs: 1000, tid: 1, state, flags: 0, priority: 10, lastCpu: 0, blockedPid: -1, blockedChid: -1, frames, ...extra };
}

function nfl(modules: ModuleRec[], samples: SampleRec[], extra: Partial<NflFile> = {}): NflFile {
  return {
    header: { version: 1, mode: F.NFL_MODE_WALL, pid: 4242, hz: 997, startNs: 1n, jitterPct: 10, ncpu: 4, flags: F.NFL_HF_SIM, seed: 7 },
    modules,
    threads: new Map([[1, "main"], [2, "worker"]]),
    servers: new Map([[7, "/proc/boot/fs-sim"]]),
    samples,
    end: { ticks: 10, samples: samples.length, dropped: 0, elapsedNs: 5000, samplerCpuNs: 100 },
    truncated: false,
    skippedRecords: 0,
    ...extra,
  };
}

function opts(files: Record<string, Uint8Array>, extra: Partial<SymbolizeOptions> = {}): SymbolizeOptions {
  return { source: "run.nfl", binDirs: ["/bins"], readFile: (p) => files[p] ?? null, ...extra };
}

const simFiles = (): Record<string, Uint8Array> => ({
  [join("/bins", "nftarget")]: simExeElf(),
  [join("/bins", "libc.so.6")]: simLibcElf(),
});

// Stack of sample i as "module:name" strings, outermost first.
function stackOf(p: Profile, i: number): string[] {
  return p.samples[i]!.stack.map((f) => {
    const fr = p.frames[f]!;
    return fr.kind === "leaf" ? fr.name : `${fr.module}:${fr.name}`;
  });
}

test("non-PIE executable and PIE libc resolve to function names", () => {
  const p = buildProfile(
    nfl([EXE_MOD, LIBC_MOD], [sample([LIBC_FN(1) + 0x20n, FN(5) + 0x30n, FN(2) + 0x40n, FN(1) + 0x10n], F.NFL_ST_REPLY, { blockedPid: 7 })]),
    opts(simFiles()),
  );
  assert.deepEqual(stackOf(p, 0), [
    "nftarget:main",
    "nftarget:worker_main",
    "nftarget:client_call",
    "libc.so.6:MsgSend",
    "[REPLY: waiting on fs-sim]",
  ]);
  assert.deepEqual(p.modules, [
    { path: "/sim/bin/nftarget", file: join("/bins", "nftarget"), status: "ok" },
    { path: "/sim/lib/libc.so.6", file: join("/bins", "libc.so.6"), status: "ok" },
  ]);
});

test("PIE with p_vaddr != p_offset and a non-zero mapping offset", () => {
  // Text segment: file offset 0x1000 linked at 0x2000, loaded at base 0x7f5500000000.
  const elf = buildElf({
    type: "dyn",
    loads: [
      { vaddr: 0x0n, offset: 0x0n, size: 0x1000n, flags: 4 },
      { vaddr: 0x2000n, offset: 0x1000n, size: 0x2000n, flags: 5 },
    ],
    symbols: [
      { name: "pie_a", addr: 0x2100n, size: 0x80n },
      { name: "pie_b", addr: 0x2180n, size: 0x80n },
    ],
    buildId: "33".repeat(20),
  });
  const mod: ModuleRec = { vaddr: 0x7f5500002000n, size: 0x2000n, fileOffset: 0x1000n, prot: 5, buildId: "33".repeat(20), path: "/usr/lib/libpie.so" };
  const p = buildProfile(
    nfl([mod], [sample([0x7f5500002140n, 0x7f55000021c0n]), sample([0x7f5500002000n])]),
    opts({ [join("/bins", "libpie.so")]: elf }),
  );
  assert.deepEqual(stackOf(p, 0), ["libpie.so:pie_b", "libpie.so:pie_a"]);
  // No symbol at ELF 0x2000: named by its ELF address, which is what addr2line takes.
  assert.deepEqual(stackOf(p, 1), ["libpie.so:libpie.so+0x2000"]);
  assert.equal(p.frames[p.samples[1]!.stack[0]!]!.kind, "unresolved");
});

// QNX 8.0, seen on the guest: /proc/boot/libc.so.6 runs in place from the boot image,
// and MAPINFO's offset for its text (0x2b5000) counts from the start of the image.
// The file's own text segment starts at offset 0.
test("a boot-image mapping ignores the reported offset and uses the executable segment", () => {
  const elf = buildElf({
    type: "dyn",
    loads: [
      { vaddr: 0x0n, offset: 0x0n, size: 0x3000n, flags: 5 },
      { vaddr: 0x4000n, offset: 0x4000n, size: 0x1000n, flags: 6 },
    ],
    symbols: [
      { name: "boot_a", addr: 0x1100n, size: 0x80n },
      { name: "boot_b", addr: 0x1180n, size: 0x80n },
    ],
    buildId: "44".repeat(20),
  });
  const at = (fileOffset: bigint, path: string): ModuleRec => ({ vaddr: 0x40695ce000n, size: 0x3000n, fileOffset, prot: 5, buildId: "44".repeat(20), path });
  const files = { [join("/bins", "libboot.so")]: elf };
  const samples = [sample([0x40695cf140n, 0x40695cf1c0n]), sample([0x40695ce010n])];
  // Offset far past the end of the file: no segment holds it.
  const far = buildProfile(nfl([at(0x2b5000n, "/proc/boot/libboot.so")], samples), opts(files));
  assert.deepEqual(stackOf(far, 0), ["libboot.so:boot_b", "libboot.so:boot_a"]);
  assert.deepEqual(stackOf(far, 1), ["libboot.so:libboot.so+0x10"]);
  // Offset that happens to fall inside the data segment: still not trusted under /proc/boot.
  const inside = buildProfile(nfl([at(0x4000n, "/proc/boot/libboot.so")], samples), opts(files));
  assert.deepEqual(stackOf(inside, 0), ["libboot.so:boot_b", "libboot.so:boot_a"]);
  // The same odd offset outside /proc/boot is believed when a segment holds it.
  const trusted = buildProfile(nfl([at(0x1000n, "/usr/lib/libboot.so")], [sample([0x40695ce140n])]), opts(files));
  assert.deepEqual(stackOf(trusted, 0), ["libboot.so:boot_a"]);
});

test("a return address equal to the next function's start resolves to the caller", () => {
  // spin_a starts exactly where worker_main ends: a call as worker_main's
  // last instruction returns to spin_a's first byte.
  const p = buildProfile(nfl([EXE_MOD], [sample([FN(3), FN(3)])]), opts(simFiles()));
  assert.deepEqual(stackOf(p, 0), ["nftarget:worker_main", "nftarget:spin_a"]);
});

test("zero-size symbols cover the gap up to the next symbol", () => {
  const elf = buildElf({
    type: "exec",
    loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x2000n }],
    symbols: [
      { name: "asm_stub", addr: 0x401000n, size: 0n },
      { name: "after", addr: 0x401200n, size: 0x10n },
    ],
    buildId: EXE_ID,
  });
  const p = buildProfile(
    nfl([{ ...EXE_MOD, size: 0x2000n }], [sample([0x4011f0n])]),
    opts({ [join("/bins", "nftarget")]: elf }),
  );
  assert.deepEqual(stackOf(p, 0), ["nftarget:asm_stub"]);
});

test("missing files and addresses outside every module stay unresolved", () => {
  const p = buildProfile(nfl([EXE_MOD], [sample([FN(3) + 0x10n, 0xdead0n])]), opts({}));
  assert.deepEqual(p.modules, [{ path: "/sim/bin/nftarget", file: null, status: "missing" }]);
  assert.deepEqual(p.frames, [
    { name: "0xdead0", module: "", kind: "unresolved" },
    { name: "nftarget+0x1310", module: "nftarget", kind: "unresolved" },
  ]);
});

test("search order: binDir basename, binDir path, then the sysroot layouts", () => {
  const exe = simExeElf();
  const resolveWith = (files: Record<string, Uint8Array>, extra: Partial<SymbolizeOptions> = {}): string | null =>
    buildProfile(nfl([EXE_MOD], []), opts(files, extra)).modules[0]!.file;
  const all = {
    [join("/bins", "nftarget")]: exe,
    [join("/bins", "/sim/bin/nftarget")]: exe,
    [join("/sdp", "/sim/bin/nftarget")]: exe,
  };
  assert.equal(resolveWith(all, { sysroot: "/sdp" }), join("/bins", "nftarget"));
  assert.equal(resolveWith({ [join("/bins", "/sim/bin/nftarget")]: exe }), join("/bins", "sim/bin/nftarget"));
  assert.equal(resolveWith({ [join("/sdp", "x86_64/lib", "nftarget")]: exe }, { sysroot: "/sdp" }), join("/sdp", "x86_64/lib/nftarget"));
  assert.equal(resolveWith({ [join("/sdp", "x86_64/usr/lib", "nftarget")]: exe }, { sysroot: "/sdp" }), join("/sdp", "x86_64/usr/lib/nftarget"));
  assert.equal(resolveWith({ [join("/sdp", "x86_64", "/sim/bin/nftarget")]: exe }, { sysroot: "/sdp" }), join("/sdp", "x86_64/sim/bin/nftarget"));
  // A same-named file that is not ELF is skipped, not fatal.
  const junk = new TextEncoder().encode("GROUP ( libc.so.6 )");
  assert.equal(resolveWith({ [join("/bins", "nftarget")]: junk, [join("/bins", "/sim/bin/nftarget")]: exe }), join("/bins", "sim/bin/nftarget"));
});

test("a missing build id on either side resolves with status nobuildid", () => {
  const noIdRecord = buildProfile(nfl([{ ...EXE_MOD, buildId: "" }], [sample([FN(3)])]), opts(simFiles()));
  assert.equal(noIdRecord.modules[0]!.status, "nobuildid");
  assert.deepEqual(stackOf(noIdRecord, 0), ["nftarget:spin_a"]);
  const noIdElf = buildProfile(nfl([EXE_MOD], [sample([FN(4)])]), opts({ [join("/bins", "nftarget")]: simExeElf("") }));
  assert.equal(noIdElf.modules[0]!.status, "nobuildid");
  assert.deepEqual(stackOf(noIdElf, 0), ["nftarget:spin_b"]);
});

test("build-id mismatch refuses without force and lists every module", () => {
  const files = {
    [join("/bins", "nftarget")]: simExeElf("ab".repeat(20)),
    [join("/bins", "libc.so.6")]: simLibcElf("cd".repeat(20)),
  };
  const file = nfl([EXE_MOD, LIBC_MOD], [sample([FN(3) + 4n, LIBC_FN(0) + 8n])]);
  assert.throws(
    () => buildProfile(file, opts(files)),
    (e: unknown) => e instanceof SymbolizeError && e.code === "BUILD_ID_MISMATCH" && e.modules.join() === "/sim/bin/nftarget,/sim/lib/libc.so.6",
  );
  const p = buildProfile(file, opts(files, { force: true }));
  assert.deepEqual(p.modules.map((m) => m.status), ["forced", "forced"]);
  assert.deepEqual(stackOf(p, 0), ["libc.so.6:__sim_thread_start", "nftarget:spin_a"]);
});

test("leaf labels", () => {
  const servers = new Map([[7, "/proc/boot/fs-sim"]]);
  assert.equal(leafLabel(F.NFL_ST_REPLY, 7, servers), "[REPLY: waiting on fs-sim]");
  assert.equal(leafLabel(F.NFL_ST_REPLY, 99, servers), "[REPLY: waiting on pid 99]");
  assert.equal(leafLabel(F.NFL_ST_SEND, -1, servers), "[SEND: waiting for pid -1 to receive]");
  assert.equal(leafLabel(F.NFL_ST_MUTEX, -1, servers), "[MUTEX: waiting for a lock]");
  assert.equal(leafLabel(F.NFL_ST_RUNNING, -1, servers), null);
  assert.equal(leafLabel(200, -1, servers), "[unknown state]");
});

test("stacks are outermost first with the leaf last; empty samples still get a leaf", () => {
  const p = buildProfile(
    nfl([EXE_MOD], [sample([], F.NFL_ST_MUTEX), sample([]), sample([FN(3) + 1n, FN(2) + 0x20n], F.NFL_ST_REPLY, { blockedPid: 99 })]),
    opts(simFiles()),
  );
  assert.deepEqual(stackOf(p, 0), ["[MUTEX: waiting for a lock]"]);
  assert.deepEqual(p.samples[1]!.stack, []);
  assert.deepEqual(stackOf(p, 2), ["nftarget:worker_main", "nftarget:spin_a", "[REPLY: waiting on pid 99]"]);
  assert.equal(p.frames[p.samples[0]!.stack[0]!]!.kind, "leaf");
  assert.equal(p.frames[p.samples[0]!.stack[0]!]!.module, "");
});

test("frames are deduplicated by name, module and kind", () => {
  const p = buildProfile(
    nfl([EXE_MOD], [
      sample([FN(3) + 0x10n, FN(2) + 0x20n]),
      sample([FN(3) + 0x90n, FN(2) + 0x40n]),
      sample([FN(3) + 0x10n, FN(2) + 0x20n], F.NFL_ST_MUTEX),
      sample([FN(3) + 0x20n], F.NFL_ST_MUTEX),
    ]),
    opts(simFiles()),
  );
  assert.deepEqual(p.frames, [
    { name: "worker_main", module: "nftarget", kind: "func" },
    { name: "spin_a", module: "nftarget", kind: "func" },
    { name: "[MUTEX: waiting for a lock]", module: "", kind: "leaf" },
  ]);
  assert.deepEqual(p.samples.map((s) => s.stack), [[0, 1], [0, 1], [0, 1, 2], [1, 2]]);
});

test("profile fields come from the stream and survive a JSON round trip", () => {
  const file = nfl([EXE_MOD, LIBC_MOD], [sample([FN(3)], F.NFL_ST_RUNNING, { tNs: 12345, tid: 2, flags: F.NFL_SF_HELD, lastCpu: 3 })], { truncated: true });
  file.header.mode = F.NFL_MODE_CPU;
  const p = buildProfile(file, opts(simFiles()));
  assert.equal(p.format, "ntoflame-profile/1");
  assert.equal(p.source, "run.nfl");
  assert.equal(p.mode, "cpu");
  assert.equal(p.pid, 4242);
  assert.equal(p.hz, 997);
  assert.equal(p.jitterPct, 10);
  assert.equal(p.ncpu, 4);
  assert.equal(p.headerFlags, F.NFL_HF_SIM);
  assert.equal(p.seed, 7);
  assert.equal(p.truncated, true);
  assert.deepEqual(p.threads, { "1": "main", "2": "worker" });
  assert.deepEqual(p.servers, { "7": "/proc/boot/fs-sim" });
  assert.deepEqual(p.end, { ticks: 10, samples: 1, dropped: 0, elapsedNs: 5000, samplerCpuNs: 100 });
  assert.deepEqual(p.samples[0], { t: 12345, tid: 2, state: F.NFL_ST_RUNNING, flags: F.NFL_SF_HELD, cpu: 3, stack: [0] });
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
  assert.equal(buildProfile(nfl([], []), opts({})).mode, "wall");
});

test("corrupt ELF bytes throw ElfError only", () => {
  const good = simExeElf();
  for (const cut of [0, 3, 20, 63, 100, good.length - 100, good.length - 1]) {
    try {
      parseElf(good.subarray(0, cut));
    } catch (e) {
      assert.ok(e instanceof ElfError, `cut at ${cut}: ${String(e)}`);
    }
  }
  // buildProfile treats an unreadable ELF as missing instead of failing the run.
  const p = buildProfile(nfl([EXE_MOD], [sample([FN(3)])]), opts({ [join("/bins", "nftarget")]: good.subarray(0, 100) }));
  assert.equal(p.modules[0]!.status, "missing");
});
