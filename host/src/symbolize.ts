// Turns a raw NflFile into a Profile: finds each module's ELF, checks build
// ids, resolves every frame to a function name and appends the wait-state
// leaf. See docs/design.md sections 3.2 and 3.4.
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { ElfError, lookup, parseElf } from "./elf.ts";
import type { ElfInfo } from "./elf.ts";
import { LEAF_LABELS, NFL_MODE_CPU, NFL_ST_UNKNOWN } from "./format.ts";
import type { FrameInfo, FrameKind, ModuleRec, ModuleResolution, NflFile, Profile, ProfileSample } from "./types.ts";

export interface SymbolizeOptions {
  source: string;
  binDirs: string[];
  sysroot?: string;
  force?: boolean;
  readFile?: (path: string) => Uint8Array | null;
}

export class SymbolizeError extends Error {
  readonly code: "BUILD_ID_MISMATCH";
  readonly modules: string[];
  constructor(modules: string[], message?: string) {
    super(message ?? `build id does not match the local file for: ${modules.join(", ")} (use --force to resolve anyway)`);
    this.name = "SymbolizeError";
    this.code = "BUILD_ID_MISMATCH";
    this.modules = modules;
  }
}

function defaultReadFile(path: string): Uint8Array | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

export function leafLabel(state: number, blockedPid: number, servers: ReadonlyMap<number, string>): string | null {
  // RUNNING maps to null on purpose, so only a state missing from the table falls back.
  const label = state in LEAF_LABELS ? (LEAF_LABELS[state] ?? null) : (LEAF_LABELS[NFL_ST_UNKNOWN] ?? null);
  if (label === null) return null;
  if (!label.includes("{server}")) return label;
  const name = blockedPid >= 0 ? servers.get(blockedPid) : undefined;
  const base = name ? posix.basename(name) : "";
  return label.replace("{server}", base !== "" ? base : `pid ${blockedPid}`);
}

// Target paths are POSIX; local search paths use the host's separator.
function candidates(path: string, opts: SymbolizeOptions): string[] {
  const base = posix.basename(path);
  const out: string[] = [];
  for (const dir of opts.binDirs) out.push(join(dir, base), join(dir, path));
  if (opts.sysroot !== undefined) {
    const s = opts.sysroot;
    out.push(join(s, path), join(s, "x86_64", path), join(s, "x86_64/lib", base), join(s, "x86_64/usr/lib", base));
  }
  return out;
}

// The record holds exactly 20 bytes; shorter ids are zero-padded on the
// target and longer ones cut, so compare the same 40 hex characters.
function normalizeBuildId(id: string): string {
  return id.length >= 40 ? id.slice(0, 40) : id.padEnd(40, "0");
}

interface Mapping {
  rec: ModuleRec;
  module: string; // basename
  elf: ElfInfo | null;
  start: bigint; // ELF virtual address of the first byte of the mapping
}

interface Located {
  elf: ElfInfo | null;
  file: string | null;
}

function locate(path: string, opts: SymbolizeOptions, read: (p: string) => Uint8Array | null): Located {
  for (const file of candidates(path, opts)) {
    const bytes = read(file);
    if (bytes === null) continue;
    try {
      return { elf: parseElf(bytes), file };
    } catch (e) {
      // A same-named file that is not a usable ELF (a linker script, a
      // stripped stub) should not stop the search.
      if (e instanceof ElfError) continue;
      throw e;
    }
  }
  return { elf: null, file: null };
}

const PAGE = 4096n;
const PF_X = 1;
const pageDown = (a: bigint): bigint => a - (a % PAGE);
const pageUp = (a: bigint): bigint => pageDown(a + PAGE - 1n);

// Files under /proc/boot live in the boot image (IFS) and run in place, so the
// offset QNX reports for their mappings counts from the start of the image, not
// of the ELF file. Seen on QNX 8.0, 2026-11-30: libc.so.6's text mapped with
// offset 0x2b5000, in a file whose text segment starts at offset 0.
const inBootImage = (path: string): boolean => path.startsWith("/proc/boot/");

/**
 * ELF virtual address of the first byte of a mapping. Normally the PT_LOAD
 * segment that holds the mapping's file offset gives it. When the offset cannot
 * be trusted (a boot-image file) or no segment holds it, the mapping is taken to
 * start at the page of an executable segment: the one whose page-rounded size
 * equals the mapping's, else the first. Only executable mappings are recorded.
 */
export function mappingStart(elf: ElfInfo, rec: { path: string; size: bigint; fileOffset: bigint }): bigint {
  if (!inBootImage(rec.path)) {
    for (const l of elf.loads) {
      if (rec.fileOffset >= l.offset && rec.fileOffset < l.offset + l.filesz) return rec.fileOffset + l.vaddr - l.offset;
    }
  }
  const exec = elf.loads.filter((l) => (l.flags & PF_X) !== 0);
  const fit = exec.find((l) => pageUp(l.vaddr + l.memsz) - pageDown(l.vaddr) === rec.size) ?? exec[0];
  if (fit !== undefined) return pageDown(fit.vaddr);
  return rec.fileOffset;
}

export function buildProfile(file: NflFile, opts: SymbolizeOptions): Profile {
  const read = opts.readFile ?? defaultReadFile;

  const modules: ModuleResolution[] = [];
  const byPath = new Map<string, { res: ModuleResolution; elf: ElfInfo | null }>();
  const mismatched: string[] = [];
  for (const rec of file.modules) {
    const seen = byPath.get(rec.path);
    if (seen) {
      // A second mapping of the same file can still disagree on build id.
      if (seen.res.status === "ok" && rec.buildId !== "" && seen.elf && seen.elf.buildId !== "" && normalizeBuildId(seen.elf.buildId) !== rec.buildId) {
        seen.res.status = "mismatch";
        mismatched.push(rec.path);
      }
      continue;
    }
    const { elf, file: local } = locate(rec.path, opts, read);
    let status: ModuleResolution["status"];
    if (!elf) status = "missing";
    else if (rec.buildId === "" || elf.buildId === "") status = "nobuildid";
    else if (normalizeBuildId(elf.buildId) === rec.buildId) status = "ok";
    else {
      status = "mismatch";
      mismatched.push(rec.path);
    }
    const res: ModuleResolution = { path: rec.path, file: local, status };
    modules.push(res);
    byPath.set(rec.path, { res, elf });
  }
  if (mismatched.length > 0) {
    if (!opts.force) throw new SymbolizeError(mismatched);
    for (const m of modules) if (m.status === "mismatch") m.status = "forced";
  }

  const mappings: Mapping[] = file.modules
    .map((rec) => {
      const elf = byPath.get(rec.path)?.elf ?? null;
      return { rec, module: posix.basename(rec.path), elf, start: elf ? mappingStart(elf, rec) : rec.fileOffset };
    })
    .sort((a, b) => (a.rec.vaddr < b.rec.vaddr ? -1 : a.rec.vaddr > b.rec.vaddr ? 1 : 0));

  const findMapping = (a: bigint): Mapping | null => {
    let lo = 0;
    let hi = mappings.length - 1;
    let found: Mapping | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const m = mappings[mid]!;
      if (m.rec.vaddr <= a) {
        found = m;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found && a < found.rec.vaddr + found.rec.size ? found : null;
  };

  const frames: FrameInfo[] = [];
  const frameIndex = new Map<string, number>();
  const intern = (name: string, module: string, kind: FrameKind): number => {
    const key = `${kind}\0${module}\0${name}`;
    let i = frameIndex.get(key);
    if (i === undefined) {
      i = frames.length;
      frames.push({ name, module, kind });
      frameIndex.set(key, i);
    }
    return i;
  };
  // Cache per address and position class (ip vs return address).
  const resolved = new Map<string, number>();
  const resolve = (a: bigint, isReturn: boolean): number => {
    const key = `${isReturn ? "r" : "i"}${a}`;
    const hit = resolved.get(key);
    if (hit !== undefined) return hit;
    // A return address points just past the call; a - 1 keeps it inside the caller.
    const q = isReturn && a > 0n ? a - 1n : a;
    const m = findMapping(q);
    let idx: number;
    if (!m) {
      idx = intern(`0x${a.toString(16)}`, "", "unresolved");
    } else {
      const sym = m.elf ? lookup(m.elf, q - m.rec.vaddr + m.start) : null;
      idx = sym
        ? intern(sym.sym.name, m.module, "func")
        : intern(`${m.module}+0x${(a - m.rec.vaddr + m.start).toString(16)}`, m.module, "unresolved");
    }
    resolved.set(key, idx);
    return idx;
  };

  const samples: ProfileSample[] = file.samples.map((s) => {
    const stack: number[] = [];
    for (let i = s.frames.length - 1; i >= 0; i--) stack.push(resolve(s.frames[i]!, i > 0));
    const leaf = leafLabel(s.state, s.blockedPid, file.servers);
    if (leaf !== null) stack.push(intern(leaf, "", "leaf"));
    return { t: s.tNs, tid: s.tid, state: s.state, flags: s.flags, cpu: s.lastCpu, stack };
  });

  const h = file.header;
  return {
    format: "ntoflame-profile/1",
    source: opts.source,
    pid: h.pid,
    mode: h.mode === NFL_MODE_CPU ? "cpu" : "wall",
    hz: h.hz,
    jitterPct: h.jitterPct,
    ncpu: h.ncpu,
    headerFlags: h.flags,
    seed: h.seed,
    threads: Object.fromEntries([...file.threads].map(([tid, name]) => [String(tid), name])),
    servers: Object.fromEntries([...file.servers].map(([pid, name]) => [String(pid), name])),
    modules,
    frames,
    samples,
    end: file.end ? { ...file.end } : null,
    truncated: file.truncated,
  };
}
