// ELF64 reader: loads, build id, symbol selection, lookup and corrupt input.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ElfError, lookup, parseElf } from "../../host/src/elf.ts";
import type { ElfInfo } from "../../host/src/elf.ts";
import { buildElf } from "./helpers/elf-build.ts";

const BUILD_ID = "1111111111111111111111111111111111111111";

// Mirrors NFL_SIM_EXE_* and NFL_SIM_FN_* in target/include/nfl_sim.h.
const SIM_EXE_NAMES = ["_start", "main", "worker_main", "spin_a", "spin_b", "client_call", "libc_work", "fsync_work", "server_main"];
function simExe(): Uint8Array {
  return buildElf({
    type: "exec",
    loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x10000n }],
    symbols: SIM_EXE_NAMES.map((name, i) => ({ name, addr: 0x401000n + BigInt(i) * 0x100n, size: 0x100n })),
    buildId: BUILD_ID,
  });
}

function names(info: ElfInfo): string[] {
  return info.symbols.map((s) => s.name);
}

// Overwrites the type nibble of every entry in the named symbol table.
function retypeSymbols(buf: Uint8Array, section: string, sttType: number): void {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const shoff = Number(v.getBigUint64(40, true));
  const shnum = v.getUint16(60, true);
  const shstr = shoff + v.getUint16(62, true) * 64;
  const strOff = Number(v.getBigUint64(shstr + 24, true));
  for (let i = 0; i < shnum; i++) {
    const s = shoff + i * 64;
    let end = strOff + v.getUint32(s, true);
    while (buf[end] !== 0) end++;
    const name = new TextDecoder().decode(buf.subarray(strOff + v.getUint32(s, true), end));
    if (name !== section) continue;
    const off = Number(v.getBigUint64(s + 24, true));
    const size = Number(v.getBigUint64(s + 32, true));
    for (let e = off + 24; e < off + size; e += 24) buf[e + 4] = (buf[e + 4]! & 0xf0) | sttType;
    return;
  }
  throw new Error(`no section ${section}`);
}

test("non-PIE executable: type, load, build id and sorted symbols", () => {
  const info = parseElf(simExe());
  assert.equal(info.type, "exec");
  assert.equal(info.buildId, BUILD_ID);
  assert.deepEqual(info.loads, [{ vaddr: 0x400000n, offset: 0n, filesz: 0x10000n, memsz: 0x10000n, flags: 5 }]);
  assert.deepEqual(names(info), SIM_EXE_NAMES);
  assert.deepEqual(info.symbols[3], { name: "spin_a", addr: 0x401300n, size: 0x100n });
});

test("shared object with only .dynsym falls back to it", () => {
  const info = parseElf(
    buildElf({
      type: "dyn",
      loads: [{ vaddr: 0x1000n, offset: 0x1000n, size: 0xf000n }],
      symbols: [
        { name: "MsgSend", addr: 0x1100n, size: 0x100n },
        { name: "__sim_thread_start", addr: 0x1000n, size: 0x100n },
      ],
      buildId: "2222222222222222222222222222222222222222",
      withSymtab: false,
      withDynsym: true,
    }),
  );
  assert.equal(info.type, "dyn");
  assert.equal(info.buildId, "2222222222222222222222222222222222222222");
  assert.deepEqual(names(info), ["__sim_thread_start", "MsgSend"]);
});

test(".symtab without functions falls back to .dynsym", () => {
  const buf = buildElf({
    type: "dyn",
    loads: [{ vaddr: 0n, offset: 0n, size: 0x2000n }],
    symbols: [{ name: "exported", addr: 0x1000n, size: 0x20n }],
    withSymtab: true,
    withDynsym: true,
  });
  retypeSymbols(buf, ".symtab", 1); // STT_OBJECT
  assert.deepEqual(names(parseElf(buf)), ["exported"]);
  retypeSymbols(buf, ".dynsym", 1);
  assert.deepEqual(parseElf(buf).symbols, []);
});

test("one symbol per address: global first, then the shorter name", () => {
  const info = parseElf(
    buildElf({
      type: "exec",
      loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x2000n }],
      symbols: [
        { name: "a_local_alias", addr: 0x401000n, size: 0x40n, global: false },
        { name: "pub", addr: 0x401000n, size: 0x40n },
        { name: "__memcpy_avx", addr: 0x401100n, size: 0x40n },
        { name: "memcpy", addr: 0x401100n, size: 0x40n },
      ],
    }),
  );
  assert.deepEqual(names(info), ["pub", "memcpy"]);
});

test("zero-size symbols reach the next symbol or the end of their section", () => {
  const info = parseElf(
    buildElf({
      type: "exec",
      loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x2000n }],
      symbols: [
        { name: "stub", addr: 0x401000n, size: 0n },
        { name: "real", addr: 0x401080n, size: 0x40n },
        { name: "tail", addr: 0x401f00n, size: 0n },
      ],
    }),
  );
  assert.deepEqual(info.symbols, [
    { name: "stub", addr: 0x401000n, size: 0x80n },
    { name: "real", addr: 0x401080n, size: 0x40n },
    { name: "tail", addr: 0x401f00n, size: 0x100n },
  ]);
});

test("lookup is size-aware", () => {
  const info = parseElf(
    buildElf({
      type: "exec",
      loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x2000n }],
      symbols: [
        { name: "f", addr: 0x401000n, size: 0x40n },
        { name: "g", addr: 0x401100n, size: 0x10n },
      ],
    }),
  );
  assert.equal(lookup(info, 0x400fffn), null);
  assert.deepEqual(lookup(info, 0x401000n), { sym: info.symbols[0], off: 0n });
  assert.deepEqual(lookup(info, 0x40103fn), { sym: info.symbols[0], off: 0x3fn });
  assert.equal(lookup(info, 0x401040n), null);
  assert.deepEqual(lookup(info, 0x401105n), { sym: info.symbols[1], off: 5n });
  assert.equal(lookup(info, 0x401110n), null);
  assert.equal(lookup({ type: "exec", buildId: "", loads: [], symbols: [] }, 0x401000n), null);
});

test("no build id gives an empty string", () => {
  const info = parseElf(
    buildElf({ type: "exec", loads: [{ vaddr: 0x400000n, offset: 0n, size: 0x1000n }], symbols: [] }),
  );
  assert.equal(info.buildId, "");
  assert.equal(info.loads.length, 1);
});

test("a real clang relocatable object (tests/fixtures/elf/tiny.o)", () => {
  const path = fileURLToPath(new URL("../fixtures/elf/tiny.o", import.meta.url));
  const info = parseElf(new Uint8Array(readFileSync(path)));
  assert.equal(info.type, "rel");
  assert.equal(info.buildId, "");
  assert.deepEqual(info.loads, []);
  // `nm -S -n tiny.o`: T spin 0x0 0x2d, t helper 0x30 0x10, T main 0x40 0x2b (counter is data).
  assert.deepEqual(info.symbols, [
    { name: "spin", addr: 0x0n, size: 0x2dn },
    { name: "helper", addr: 0x30n, size: 0x10n },
    { name: "main", addr: 0x40n, size: 0x2bn },
  ]);
});

test("non-ELF and unsupported input", () => {
  const code = (buf: Uint8Array): string => {
    try {
      parseElf(buf);
      return "ok";
    } catch (e) {
      assert.ok(e instanceof ElfError);
      return e.code;
    }
  };
  assert.equal(code(new Uint8Array(0)), "NOT_ELF");
  assert.equal(code(new TextEncoder().encode("#!/bin/sh\necho hi\n")), "NOT_ELF");
  const elf = simExe();
  const elf32 = elf.slice();
  elf32[4] = 1;
  assert.equal(code(elf32), "UNSUPPORTED");
  const bigEndian = elf.slice();
  bigEndian[5] = 2;
  assert.equal(code(bigEndian), "UNSUPPORTED");
  assert.equal(code(elf.slice(0, 40)), "MALFORMED");
});

test("targeted corruption throws MALFORMED", () => {
  const base = simExe();
  const patch = (off: number, value: bigint, bytes: 2 | 4 | 8): Uint8Array => {
    const b = base.slice();
    const v = new DataView(b.buffer);
    if (bytes === 2) v.setUint16(off, Number(value), true);
    else if (bytes === 4) v.setUint32(off, Number(value), true);
    else v.setBigUint64(off, value, true);
    return b;
  };
  const cases = [
    patch(32, 0xffffffffffffffffn, 8), // e_phoff
    patch(40, BigInt(base.length - 10), 8), // e_shoff near the end
    patch(56, 0xffffn, 2), // e_phnum
    patch(60, 0xffffn, 2), // e_shnum
    patch(62, 0xfff0n, 2), // e_shstrndx
    patch(58, 8n, 2), // e_shentsize too small
  ];
  for (const [i, buf] of cases.entries()) {
    assert.throws(() => parseElf(buf), (e: unknown) => e instanceof ElfError && e.code === "MALFORMED", `case ${i}`);
  }
});

test("fuzz: truncations and random byte flips only ever throw ElfError", () => {
  const bases = [simExe(), new Uint8Array(readFileSync(fileURLToPath(new URL("../fixtures/elf/tiny.o", import.meta.url))))];
  let seed = 0x9e3779b9;
  const rand = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  const tryParse = (buf: Uint8Array, what: string): void => {
    try {
      parseElf(buf);
    } catch (e) {
      if (!(e instanceof ElfError)) assert.fail(`${what}: threw ${String(e)}`);
    }
  };
  for (const base of bases) {
    // Metadata lives at the tail; truncate everywhere in the last 2 KiB.
    for (let len = Math.max(0, base.length - 2048); len < base.length; len++) tryParse(base.subarray(0, len), `truncated to ${len}`);
    for (let n = 0; n < 2000; n++) {
      const buf = base.slice();
      const flips = 1 + Math.floor(rand() * 8);
      for (let f = 0; f < flips; f++) {
        // Bias flips toward the header and the metadata at the end of the file.
        const at = rand() < 0.3 ? Math.floor(rand() * 64) : base.length - 1 - Math.floor(rand() * Math.min(base.length, 1024));
        buf[at] = Math.floor(rand() * 256);
      }
      tryParse(buf, `flip run ${n}`);
    }
  }
});
