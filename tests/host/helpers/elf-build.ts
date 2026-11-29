// Test-only ELF64 little-endian writer. No linker is installed on the Mac, so
// executable and shared-object fixtures are built here byte for byte: ELF
// header, one PT_LOAD per load (plus PT_NOTE for a build id), one PROGBITS
// section per load, and the symbol, string and note sections.

export interface BuildElfLoad {
  vaddr: bigint;
  offset: bigint;
  size: bigint;
  flags?: number; // PF_* bits; default R+X
}

export interface BuildElfSymbol {
  name: string;
  addr: bigint;
  size: bigint;
  global?: boolean; // default true
}

export interface BuildElfSpec {
  type: "exec" | "dyn";
  loads: BuildElfLoad[];
  symbols: BuildElfSymbol[];
  buildId?: string; // hex, usually 40 chars
  withSymtab?: boolean; // default true
  withDynsym?: boolean; // default false
}

const PF_X = 1;
const PF_R = 4;
const SHT_PROGBITS = 1;
const SHT_SYMTAB = 2;
const SHT_STRTAB = 3;
const SHT_NOTE = 7;
const SHT_DYNSYM = 11;
const SHF_ALLOC = 2n;
const SHF_EXECINSTR = 4n;
const SHN_ABS = 0xfff1;
const STT_FUNC = 2;

interface Sec {
  name: string;
  type: number;
  flags: bigint;
  addr: bigint;
  offset: bigint;
  size: bigint;
  link: number;
  info: number;
  align: bigint;
  entsize: bigint;
  data?: Uint8Array; // written at offset when present
}

class StrTab {
  bytes: number[] = [0];
  add(s: string): number {
    const off = this.bytes.length;
    for (const b of new TextEncoder().encode(s)) this.bytes.push(b);
    this.bytes.push(0);
    return off;
  }
  build(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

const align8 = (n: number): number => Math.ceil(n / 8) * 8;

function symTable(spec: BuildElfSpec, loadSection: (addr: bigint) => number): { syms: Uint8Array; strs: Uint8Array; firstGlobal: number } {
  const strs = new StrTab();
  // Locals must come before globals; sh_info is the index of the first global.
  const ordered = [...spec.symbols.filter((s) => s.global === false), ...spec.symbols.filter((s) => s.global !== false)];
  const syms = new Uint8Array((ordered.length + 1) * 24);
  const v = new DataView(syms.buffer);
  ordered.forEach((s, i) => {
    const o = (i + 1) * 24;
    v.setUint32(o, strs.add(s.name), true);
    v.setUint8(o + 4, ((s.global === false ? 0 : 1) << 4) | STT_FUNC);
    v.setUint8(o + 5, 0);
    v.setUint16(o + 6, loadSection(s.addr), true);
    v.setBigUint64(o + 8, s.addr, true);
    v.setBigUint64(o + 16, s.size, true);
  });
  const firstGlobal = 1 + spec.symbols.filter((s) => s.global === false).length;
  return { syms, strs: strs.build(), firstGlobal };
}

function buildIdNote(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})+$/.test(hex)) throw new Error(`buildElf: build id must be lowercase hex bytes, got "${hex}"`);
  const desc = hex.length / 2;
  const out = new Uint8Array(16 + Math.ceil(desc / 4) * 4);
  const v = new DataView(out.buffer);
  v.setUint32(0, 4, true);
  v.setUint32(4, desc, true);
  v.setUint32(8, 3, true); // NT_GNU_BUILD_ID
  out.set([0x47, 0x4e, 0x55, 0], 12); // "GNU\0"
  for (let i = 0; i < desc; i++) out[16 + i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function buildElf(spec: BuildElfSpec): Uint8Array {
  const withSymtab = spec.withSymtab ?? true;
  const withDynsym = spec.withDynsym ?? false;
  const hasNote = spec.buildId !== undefined && spec.buildId !== "";
  const nph = spec.loads.length + (hasNote ? 1 : 0);

  const sections: Sec[] = [
    { name: "", type: 0, flags: 0n, addr: 0n, offset: 0n, size: 0n, link: 0, info: 0, align: 0n, entsize: 0n },
  ];
  spec.loads.forEach((l, i) => {
    sections.push({
      name: i === 0 ? ".text" : `.text${i}`,
      type: SHT_PROGBITS,
      flags: SHF_ALLOC | SHF_EXECINSTR,
      addr: l.vaddr,
      offset: l.offset,
      size: l.size,
      link: 0,
      info: 0,
      align: 16n,
      entsize: 0n,
    });
  });
  const loadSection = (addr: bigint): number => {
    const i = spec.loads.findIndex((l) => addr >= l.vaddr && addr < l.vaddr + l.size);
    return i < 0 ? SHN_ABS : i + 1;
  };

  // Metadata goes after the highest byte any PT_LOAD covers, so loads keep
  // the exact file ranges the spec asks for.
  let cursor = 64 + nph * 56;
  for (const l of spec.loads) cursor = Math.max(cursor, Number(l.offset + l.size));
  const place = (data: Uint8Array): bigint => {
    cursor = align8(cursor);
    const at = BigInt(cursor);
    cursor += data.length;
    return at;
  };
  const addData = (sec: Omit<Sec, "offset" | "size">, data: Uint8Array): number => {
    sections.push({ ...sec, offset: place(data), size: BigInt(data.length), data });
    return sections.length - 1;
  };

  let noteIndex = -1;
  if (hasNote) {
    noteIndex = addData(
      { name: ".note.gnu.build-id", type: SHT_NOTE, flags: SHF_ALLOC, addr: 0n, link: 0, info: 0, align: 4n, entsize: 0n },
      buildIdNote(spec.buildId!),
    );
  }
  const addSymbols = (tabName: string, strName: string, type: number): void => {
    const t = symTable(spec, loadSection);
    const symIndex = sections.length;
    addData({ name: tabName, type, flags: 0n, addr: 0n, link: symIndex + 1, info: t.firstGlobal, align: 8n, entsize: 24n }, t.syms);
    addData({ name: strName, type: SHT_STRTAB, flags: 0n, addr: 0n, link: 0, info: 0, align: 1n, entsize: 0n }, t.strs);
  };
  if (withSymtab) addSymbols(".symtab", ".strtab", SHT_SYMTAB);
  if (withDynsym) addSymbols(".dynsym", ".dynstr", SHT_DYNSYM);

  const shstr = new StrTab();
  const nameOffsets = sections.map((s) => (s.name === "" ? 0 : shstr.add(s.name)));
  const shstrndx = sections.length;
  const shstrOff = shstr.add(".shstrtab");
  const shstrData = shstr.build();
  sections.push({
    name: ".shstrtab", type: SHT_STRTAB, flags: 0n, addr: 0n, offset: place(shstrData), size: BigInt(shstrData.length),
    link: 0, info: 0, align: 1n, entsize: 0n, data: shstrData,
  });
  nameOffsets.push(shstrOff);

  cursor = align8(cursor);
  const shoff = cursor;
  const total = shoff + sections.length * 64;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);

  out.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 0); // ELF64, little-endian, version 1
  v.setUint16(16, spec.type === "exec" ? 2 : 3, true);
  v.setUint16(18, 62, true); // EM_X86_64
  v.setUint32(20, 1, true);
  v.setBigUint64(24, spec.symbols[0]?.addr ?? 0n, true);
  v.setBigUint64(32, 64n, true);
  v.setBigUint64(40, BigInt(shoff), true);
  v.setUint16(52, 64, true);
  v.setUint16(54, 56, true);
  v.setUint16(56, nph, true);
  v.setUint16(58, 64, true);
  v.setUint16(60, sections.length, true);
  v.setUint16(62, shstrndx, true);

  spec.loads.forEach((l, i) => {
    const p = 64 + i * 56;
    v.setUint32(p, 1, true); // PT_LOAD
    v.setUint32(p + 4, l.flags ?? PF_R | PF_X, true);
    v.setBigUint64(p + 8, l.offset, true);
    v.setBigUint64(p + 16, l.vaddr, true);
    v.setBigUint64(p + 24, l.vaddr, true);
    v.setBigUint64(p + 32, l.size, true);
    v.setBigUint64(p + 40, l.size, true);
    v.setBigUint64(p + 48, 0x1000n, true);
  });
  if (hasNote) {
    const note = sections[noteIndex]!;
    const p = 64 + spec.loads.length * 56;
    v.setUint32(p, 4, true); // PT_NOTE
    v.setUint32(p + 4, PF_R, true);
    v.setBigUint64(p + 8, note.offset, true);
    v.setBigUint64(p + 32, note.size, true);
    v.setBigUint64(p + 40, note.size, true);
    v.setBigUint64(p + 48, 4n, true);
  }

  sections.forEach((s, i) => {
    if (s.data) out.set(s.data, Number(s.offset));
    const o = shoff + i * 64;
    v.setUint32(o, nameOffsets[i]!, true);
    v.setUint32(o + 4, s.type, true);
    v.setBigUint64(o + 8, s.flags, true);
    v.setBigUint64(o + 16, s.addr, true);
    v.setBigUint64(o + 24, s.offset, true);
    v.setBigUint64(o + 32, s.size, true);
    v.setUint32(o + 40, s.link, true);
    v.setUint32(o + 44, s.info, true);
    v.setBigUint64(o + 48, s.align, true);
    v.setBigUint64(o + 56, s.entsize, true);
  });
  return out;
}
