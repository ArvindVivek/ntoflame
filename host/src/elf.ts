// Minimal ELF64 little-endian reader: PT_LOAD segments, the GNU build id and
// function symbols. Every read is bounds-checked so a corrupt file throws
// ElfError, never a RangeError.

export interface ElfSymbol {
  name: string;
  addr: bigint;
  size: bigint;
}

export interface ElfLoad {
  vaddr: bigint;
  offset: bigint;
  filesz: bigint;
  memsz: bigint;
  flags: number;
}

export interface ElfInfo {
  type: "exec" | "dyn" | "rel" | "other";
  buildId: string;
  loads: ElfLoad[];
  symbols: ElfSymbol[];
}

export type ElfErrorCode = "NOT_ELF" | "UNSUPPORTED" | "MALFORMED";

export class ElfError extends Error {
  readonly code: ElfErrorCode;
  constructor(code: ElfErrorCode, message: string) {
    super(message);
    this.name = "ElfError";
    this.code = code;
  }
}

const EHDR_BYTES = 64;
const PHDR_BYTES = 56;
const SHDR_BYTES = 64;
const SYM_BYTES = 24;

const PT_LOAD = 1;
const PT_NOTE = 4;
const SHT_SYMTAB = 2;
const SHT_NOTE = 7;
const SHT_NOBITS = 8;
const SHT_DYNSYM = 11;
const STT_FUNC = 2;
const STB_LOCAL = 0;
const STB_GLOBAL = 1;
const STB_WEAK = 2;
const SHN_UNDEF = 0;
const SHN_LORESERVE = 0xff00;
const SHN_XINDEX = 0xffff;
const NT_GNU_BUILD_ID = 3;

interface Section {
  name: number; // offset into .shstrtab
  type: number;
  addr: bigint;
  offset: number;
  size: number;
  link: number;
  addralign: bigint;
  entsize: bigint;
}

interface RawSym extends ElfSymbol {
  bind: number;
  end: bigint | null; // end of the symbol's section, when known
}

class Reader {
  readonly buf: Uint8Array;
  readonly view: DataView;
  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  check(off: number, len: number, what: string): void {
    if (!Number.isSafeInteger(off) || off < 0 || len < 0 || off + len > this.buf.length) {
      throw new ElfError("MALFORMED", `${what} at offset ${off} (+${len}) is outside the file`);
    }
  }
  u8(off: number): number {
    this.check(off, 1, "byte");
    return this.view.getUint8(off);
  }
  u16(off: number): number {
    this.check(off, 2, "u16");
    return this.view.getUint16(off, true);
  }
  u32(off: number): number {
    this.check(off, 4, "u32");
    return this.view.getUint32(off, true);
  }
  u64(off: number): bigint {
    this.check(off, 8, "u64");
    return this.view.getBigUint64(off, true);
  }
  // A u64 file offset or size, which must fit inside the file.
  offset(off: number, what: string): number {
    const v = this.u64(off);
    if (v > BigInt(this.buf.length)) {
      throw new ElfError("MALFORMED", `${what} ${v} is larger than the file`);
    }
    return Number(v);
  }
  cstr(off: number, limit: number, what: string): string {
    this.check(off, 0, what);
    const end = Math.min(limit, this.buf.length);
    let i = off;
    while (i < end && this.buf[i] !== 0) i++;
    if (i >= end) throw new ElfError("MALFORMED", `${what} at offset ${off} is not terminated`);
    return decoder.decode(this.buf.subarray(off, i));
  }
}

const decoder = new TextDecoder("utf-8");

export function parseElf(buf: Uint8Array): ElfInfo {
  if (buf.length < 4 || buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    throw new ElfError("NOT_ELF", "not an ELF file (bad magic)");
  }
  if (buf.length < 6) throw new ElfError("MALFORMED", "ELF header is truncated");
  if (buf[4] !== 2) throw new ElfError("UNSUPPORTED", "only 64-bit ELF files are supported");
  if (buf[5] !== 1) throw new ElfError("UNSUPPORTED", "only little-endian ELF files are supported");
  if (buf.length < EHDR_BYTES) throw new ElfError("MALFORMED", "ELF header is truncated");

  const r = new Reader(buf);
  const eType = r.u16(16);
  const type = eType === 1 ? "rel" : eType === 2 ? "exec" : eType === 3 ? "dyn" : "other";

  const loads: ElfLoad[] = [];
  const notes: { offset: number; size: number; align: bigint }[] = [];
  const phoff = r.offset(32, "program header offset");
  const phentsize = r.u16(54);
  const phnum = r.u16(56);
  if (phnum > 0) {
    if (phentsize < PHDR_BYTES) throw new ElfError("MALFORMED", `program header size ${phentsize} is too small`);
    r.check(phoff, phnum * phentsize, "program header table");
    for (let i = 0; i < phnum; i++) {
      const p = phoff + i * phentsize;
      const pType = r.u32(p);
      if (pType === PT_LOAD) {
        loads.push({ vaddr: r.u64(p + 16), offset: r.u64(p + 8), filesz: r.u64(p + 32), memsz: r.u64(p + 40), flags: r.u32(p + 4) });
      } else if (pType === PT_NOTE) {
        const offset = r.offset(p + 8, "note segment offset");
        const size = r.offset(p + 32, "note segment size");
        notes.push({ offset, size, align: r.u64(p + 48) });
      }
    }
  }

  const sections = readSections(r);
  const shstrndx = sectionNameIndex(r, sections);
  const shstr = shstrndx > 0 ? sections[shstrndx] : undefined;
  const sectionName = (s: Section): string => {
    if (!shstr || shstr.type === SHT_NOBITS) return "";
    if (s.name >= shstr.size) throw new ElfError("MALFORMED", `section name offset ${s.name} is outside .shstrtab`);
    return r.cstr(shstr.offset + s.name, shstr.offset + shstr.size, "section name");
  };

  // Prefer the dedicated build-id section, then any other note.
  const noteSections = sections.filter((s) => s.type === SHT_NOTE);
  noteSections.sort((a, b) => Number(sectionName(b) === ".note.gnu.build-id") - Number(sectionName(a) === ".note.gnu.build-id"));
  let buildId = "";
  for (const n of [...noteSections.map((s) => ({ offset: s.offset, size: s.size, align: s.addralign })), ...notes]) {
    buildId = findBuildId(r, n.offset, n.size, n.align);
    if (buildId !== "") break;
  }

  let symbols = readSymbols(r, sections, SHT_SYMTAB, type);
  if (symbols.length === 0) symbols = readSymbols(r, sections, SHT_DYNSYM, type);

  return { type, buildId, loads, symbols };
}

function readSections(r: Reader): Section[] {
  const shoff = r.offset(40, "section header offset");
  const shentsize = r.u16(58);
  let shnum = r.u16(60);
  if (shoff === 0) return [];
  if (shentsize < SHDR_BYTES) throw new ElfError("MALFORMED", `section header size ${shentsize} is too small`);
  // Extended numbering: the real count lives in section 0's sh_size.
  if (shnum === 0) shnum = r.offset(shoff + 32, "extended section count");
  r.check(shoff, shnum * shentsize, "section header table");
  const out: Section[] = [];
  for (let i = 0; i < shnum; i++) {
    const s = shoff + i * shentsize;
    const type = r.u32(s + 4);
    const offset = r.offset(s + 24, "section offset");
    const size = type === SHT_NOBITS ? 0 : r.offset(s + 32, "section size");
    if (type !== SHT_NOBITS) r.check(offset, size, "section data");
    out.push({
      name: r.u32(s),
      type,
      addr: r.u64(s + 16),
      offset,
      size,
      link: r.u32(s + 40),
      addralign: r.u64(s + 48),
      entsize: r.u64(s + 56),
    });
  }
  return out;
}

function sectionNameIndex(r: Reader, sections: Section[]): number {
  let idx = r.u16(62);
  if (idx === SHN_XINDEX) idx = sections[0]?.link ?? 0;
  if (idx >= sections.length) {
    if (sections.length === 0) return 0;
    throw new ElfError("MALFORMED", `section name table index ${idx} is out of range`);
  }
  return idx;
}

function findBuildId(r: Reader, offset: number, size: number, align: bigint): string {
  const a = align === 8n ? 8 : 4;
  const pad = (n: number): number => Math.ceil(n / a) * a;
  r.check(offset, size, "note data");
  let p = offset;
  const end = offset + size;
  while (p + 12 <= end) {
    const namesz = r.u32(p);
    const descsz = r.u32(p + 4);
    const ntype = r.u32(p + 8);
    const nameOff = p + 12;
    const descOff = nameOff + pad(namesz);
    const next = descOff + pad(descsz);
    if (descOff + descsz > end) throw new ElfError("MALFORMED", "note entry runs past its section");
    if (ntype === NT_GNU_BUILD_ID && namesz === 4 && r.u32(nameOff) === 0x00554e47 /* "GNU\0" */ && descsz > 0) {
      let hex = "";
      for (let i = 0; i < descsz; i++) hex += r.u8(descOff + i).toString(16).padStart(2, "0");
      return hex;
    }
    if (next <= p) break;
    p = next;
  }
  return "";
}

function readSymbols(r: Reader, sections: Section[], shType: number, type: ElfInfo["type"]): ElfSymbol[] {
  const raw: RawSym[] = [];
  for (const sec of sections) {
    if (sec.type !== shType) continue;
    if (sec.entsize !== 0n && sec.entsize < BigInt(SYM_BYTES)) {
      throw new ElfError("MALFORMED", `symbol entry size ${sec.entsize} is too small`);
    }
    const entsize = sec.entsize === 0n ? SYM_BYTES : Number(sec.entsize);
    const strtab = sections[sec.link];
    if (!strtab || strtab.type === SHT_NOBITS) throw new ElfError("MALFORMED", `symbol table links to missing string table ${sec.link}`);
    const count = Math.floor(sec.size / entsize);
    for (let i = 1; i < count; i++) {
      const s = sec.offset + i * entsize;
      const info = r.u8(s + 4);
      const shndx = r.u16(s + 6);
      if ((info & 0xf) !== STT_FUNC || shndx === SHN_UNDEF) continue;
      const nameOff = r.u32(s);
      if (nameOff === 0) continue;
      if (nameOff >= strtab.size) throw new ElfError("MALFORMED", `symbol name offset ${nameOff} is outside its string table`);
      const name = r.cstr(strtab.offset + nameOff, strtab.offset + strtab.size, "symbol name");
      const addr = r.u64(s + 8);
      let end: bigint | null = null;
      const home = shndx < SHN_LORESERVE ? sections[shndx] : undefined;
      if (home) end = (type === "rel" ? 0n : home.addr) + BigInt(home.size);
      raw.push({ name, addr, size: r.u64(s + 16), bind: info >> 4, end });
    }
  }
  return finishSymbols(raw);
}

function bindRank(bind: number): number {
  return bind === STB_GLOBAL ? 0 : bind === STB_WEAK ? 1 : bind === STB_LOCAL ? 3 : 2;
}

// Sort, keep one symbol per address, and give zero-size symbols a size that
// reaches the next symbol (or the end of their section).
function finishSymbols(raw: RawSym[]): ElfSymbol[] {
  raw.sort((a, b) => {
    if (a.addr !== b.addr) return a.addr < b.addr ? -1 : 1;
    const rank = bindRank(a.bind) - bindRank(b.bind);
    if (rank !== 0) return rank;
    if (a.name.length !== b.name.length) return a.name.length - b.name.length;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const kept: RawSym[] = [];
  for (const s of raw) {
    const prev = kept[kept.length - 1];
    if (prev && prev.addr === s.addr) {
      if (prev.size === 0n && s.size > 0n) prev.size = s.size;
      if (prev.end === null) prev.end = s.end;
      continue;
    }
    kept.push({ ...s });
  }
  for (let i = 0; i < kept.length; i++) {
    const s = kept[i]!;
    if (s.size !== 0n) continue;
    let end = kept[i + 1]?.addr ?? null;
    if (s.end !== null && s.end > s.addr && (end === null || s.end < end)) end = s.end;
    if (end !== null && end > s.addr) s.size = end - s.addr;
  }
  return kept.map((s) => ({ name: s.name, addr: s.addr, size: s.size }));
}

export function lookup(info: ElfInfo, addr: bigint): { sym: ElfSymbol; off: bigint } | null {
  const syms = info.symbols;
  let lo = 0;
  let hi = syms.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (syms[mid]!.addr <= addr) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const sym = syms[found];
  if (!sym) return null;
  const off = addr - sym.addr;
  // A symbol whose size is still zero (nothing after it) matches only its own address.
  if (off < sym.size || (sym.size === 0n && off === 0n)) return { sym, off };
  return null;
}
