// Test-only NFL1 encoder. Builds streams byte for byte per
// target/include/nfl_format.h so host tests do not depend on the C writer.
// The C writer is checked against the reader separately (round-trip test).
import * as F from "../../../host/src/format.ts";

export interface BuildModule {
  vaddr: bigint;
  size: bigint;
  fileOffset?: bigint;
  prot?: number;
  buildId?: string; // 40 hex chars, or "" for zeros
  path: string;
}

export interface BuildSample {
  tNs: number;
  tid: number;
  state: number;
  flags?: number;
  priority?: number;
  lastCpu?: number;
  blockedPid?: number;
  blockedChid?: number;
  frames: bigint[];
}

export type BuildRecord =
  | { type: "module"; m: BuildModule }
  | { type: "thread"; tid: number; name: string }
  | { type: "sample"; s: BuildSample }
  | { type: "server"; pid: number; name: string }
  | { type: "end"; ticks: number; samples: number; dropped?: number; elapsedNs: number; samplerCpuNs?: number }
  | { type: "raw"; recType: number; payload: Uint8Array };

export interface BuildSpec {
  version?: number;
  mode?: number;
  pid?: number;
  hz?: number;
  startNs?: bigint;
  jitterPct?: number;
  ncpu?: number;
  flags?: number;
  seed?: number;
  records: BuildRecord[];
}

class Out {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); }
  u16(v: number) { this.u8(v); this.u8(v >>> 8); }
  u32(v: number) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff); }
  i32(v: number) { this.u32(v >>> 0); }
  u64(v: bigint | number) {
    const b = BigInt.asUintN(64, BigInt(v));
    this.u32(Number(b & 0xffffffffn));
    this.u32(Number(b >> 32n));
  }
  bytes(b: Uint8Array) { for (const x of b) this.u8(x); }
  str(s: string) {
    const b = new TextEncoder().encode(s);
    this.u16(b.length);
    this.bytes(b);
  }
  get length() { return this.parts.length; }
  done(): Uint8Array { return Uint8Array.from(this.parts); }
}

function hexBytes(hex: string, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n && 2 * i + 1 < hex.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function payload(r: BuildRecord): { type: number; body: Uint8Array } {
  const o = new Out();
  switch (r.type) {
    case "module":
      o.u64(r.m.vaddr); o.u64(r.m.size); o.u64(r.m.fileOffset ?? 0n); o.u32(r.m.prot ?? 5);
      o.bytes(hexBytes(r.m.buildId ?? "", 20)); o.str(r.m.path);
      return { type: F.NFL_REC_MODULE, body: o.done() };
    case "thread":
      o.u32(r.tid); o.str(r.name);
      return { type: F.NFL_REC_THREAD, body: o.done() };
    case "sample": {
      const s = r.s;
      o.u64(s.tNs); o.u32(s.tid); o.u8(s.state); o.u8(s.flags ?? 0); o.u8(s.priority ?? 10); o.u8(0);
      o.u16(s.lastCpu ?? 0); o.u16(s.frames.length); o.i32(s.blockedPid ?? -1); o.i32(s.blockedChid ?? -1); o.u32(0);
      for (const f of s.frames) o.u64(f);
      return { type: F.NFL_REC_SAMPLE, body: o.done() };
    }
    case "server":
      o.u32(r.pid); o.str(r.name);
      return { type: F.NFL_REC_SERVER, body: o.done() };
    case "end":
      o.u64(r.ticks); o.u64(r.samples); o.u64(r.dropped ?? 0); o.u64(r.elapsedNs); o.u64(r.samplerCpuNs ?? 0); o.u64(0);
      return { type: F.NFL_REC_END, body: o.done() };
    case "raw":
      return { type: r.recType, body: r.payload };
  }
}

export function buildNfl(spec: BuildSpec): Uint8Array {
  const o = new Out();
  o.bytes(new TextEncoder().encode(F.NFL_MAGIC));
  o.u16(spec.version ?? F.NFL_VERSION); o.u16(spec.mode ?? F.NFL_MODE_WALL);
  o.u32(spec.pid ?? 100); o.u32(spec.hz ?? 499); o.u64(spec.startNs ?? 0n);
  o.u32(spec.jitterPct ?? 10); o.u32(spec.ncpu ?? 2); o.u32(spec.flags ?? 0); o.u32(spec.seed ?? 1); o.u64(0);
  for (const r of spec.records) {
    const { type, body } = payload(r);
    o.u8(type); o.u8(0); o.u16(body.length); o.bytes(body);
  }
  return o.done();
}
