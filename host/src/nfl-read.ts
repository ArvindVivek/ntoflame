// NFL1 stream reader: bytes in, NflFile out. Layout is in target/include/nfl_format.h.
// Every read is bounds-checked, so any input either parses or throws NflError.
import {
  NFL_END_BYTES,
  NFL_HEADER_BYTES,
  NFL_MAGIC,
  NFL_MODULE_FIXED_BYTES,
  NFL_REC_END,
  NFL_REC_MODULE,
  NFL_REC_SAMPLE,
  NFL_REC_SERVER,
  NFL_REC_THREAD,
  NFL_SAMPLE_FIXED_BYTES,
  NFL_VERSION,
} from "./format.ts";
import type { EndRec, ModuleRec, NflErrorCode, NflFile, NflHeader, SampleRec } from "./types.ts";

export class NflError extends Error {
  readonly code: NflErrorCode;
  readonly offset: number; // byte offset in the stream where the problem starts

  constructor(code: NflErrorCode, offset: number, message: string) {
    super(message);
    this.name = "NflError";
    this.code = code;
    this.offset = offset;
  }
}

const RECORD_PREFIX_BYTES = 4; // u8 type, u8 reserved, u16 payload length
const BUILD_ID_BYTES = 20;

// Non-fatal: a corrupt name becomes U+FFFD characters rather than an exception.
const utf8 = new TextDecoder("utf-8", { fatal: false });

function buildIdHex(bytes: Uint8Array): string {
  let hex = "";
  let allZero = true;
  for (const b of bytes) {
    if (b !== 0) allZero = false;
    hex += b.toString(16).padStart(2, "0");
  }
  return allZero ? "" : hex;
}

// Reads a u16-length string at `at` inside the record payload [at, end).
function readStr(dv: DataView, buf: Uint8Array, at: number, end: number, recOffset: number, what: string): string {
  if (at + 2 > end) throw new NflError("BAD_RECORD", recOffset, `${what}: no room for the string length`);
  const n = dv.getUint16(at, true);
  if (at + 2 + n > end) throw new NflError("BAD_RECORD", recOffset, `${what}: string of ${n} bytes overruns the record`);
  return utf8.decode(buf.subarray(at + 2, at + 2 + n));
}

export function parseNfl(buf: Uint8Array): NflFile {
  if (buf.length >= 4) {
    for (let i = 0; i < 4; i++) {
      if (buf[i] !== NFL_MAGIC.charCodeAt(i)) throw new NflError("BAD_MAGIC", 0, "not an NFL1 stream (bad magic)");
    }
  }
  if (buf.length < NFL_HEADER_BYTES) {
    // Fewer than 4 bytes cannot be told apart from a short file with the right magic.
    throw new NflError("SHORT_HEADER", 0, `header needs ${NFL_HEADER_BYTES} bytes, got ${buf.length}`);
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const version = dv.getUint16(4, true);
  if (version !== NFL_VERSION) throw new NflError("BAD_VERSION", 4, `unsupported NFL version ${version}`);
  const header: NflHeader = {
    version,
    mode: dv.getUint16(6, true),
    pid: dv.getUint32(8, true),
    hz: dv.getUint32(12, true),
    startNs: dv.getBigUint64(16, true),
    jitterPct: dv.getUint32(24, true),
    ncpu: dv.getUint32(28, true),
    flags: dv.getUint32(32, true),
    seed: dv.getUint32(36, true),
  };

  const modules: ModuleRec[] = [];
  const threads = new Map<number, string>();
  const servers = new Map<number, string>();
  const samples: SampleRec[] = [];
  let end: EndRec | null = null;
  let skippedRecords = 0;
  let partialTail = false;

  let pos = NFL_HEADER_BYTES;
  while (pos < buf.length) {
    if (pos + RECORD_PREFIX_BYTES > buf.length) {
      partialTail = true;
      break;
    }
    const type = buf[pos]!;
    const len = dv.getUint16(pos + 2, true);
    const p = pos + RECORD_PREFIX_BYTES;
    const recEnd = p + len;
    if (recEnd > buf.length) {
      partialTail = true;
      break;
    }

    switch (type) {
      case NFL_REC_MODULE: {
        if (len < NFL_MODULE_FIXED_BYTES) throw new NflError("BAD_RECORD", pos, `MODULE record of ${len} bytes is shorter than ${NFL_MODULE_FIXED_BYTES}`);
        modules.push({
          vaddr: dv.getBigUint64(p, true),
          size: dv.getBigUint64(p + 8, true),
          fileOffset: dv.getBigUint64(p + 16, true),
          prot: dv.getUint32(p + 24, true),
          buildId: buildIdHex(buf.subarray(p + 28, p + 28 + BUILD_ID_BYTES)),
          path: readStr(dv, buf, p + NFL_MODULE_FIXED_BYTES, recEnd, pos, "MODULE path"),
        });
        break;
      }
      case NFL_REC_THREAD: {
        if (len < 4) throw new NflError("BAD_RECORD", pos, `THREAD record of ${len} bytes is shorter than 4`);
        threads.set(dv.getUint32(p, true), readStr(dv, buf, p + 4, recEnd, pos, "THREAD name"));
        break;
      }
      case NFL_REC_SERVER: {
        if (len < 4) throw new NflError("BAD_RECORD", pos, `SERVER record of ${len} bytes is shorter than 4`);
        servers.set(dv.getUint32(p, true), readStr(dv, buf, p + 4, recEnd, pos, "SERVER name"));
        break;
      }
      case NFL_REC_SAMPLE: {
        if (len < NFL_SAMPLE_FIXED_BYTES) throw new NflError("BAD_RECORD", pos, `SAMPLE record of ${len} bytes is shorter than ${NFL_SAMPLE_FIXED_BYTES}`);
        const nframes = dv.getUint16(p + 18, true);
        if (NFL_SAMPLE_FIXED_BYTES + nframes * 8 > len) {
          throw new NflError("BAD_RECORD", pos, `SAMPLE declares ${nframes} frames but holds ${len - NFL_SAMPLE_FIXED_BYTES} bytes of them`);
        }
        const frames: bigint[] = [];
        for (let i = 0; i < nframes; i++) frames.push(dv.getBigUint64(p + NFL_SAMPLE_FIXED_BYTES + i * 8, true));
        samples.push({
          tNs: Number(dv.getBigUint64(p, true)),
          tid: dv.getUint32(p + 8, true),
          state: buf[p + 12]!,
          flags: buf[p + 13]!,
          priority: buf[p + 14]!,
          lastCpu: dv.getUint16(p + 16, true),
          blockedPid: dv.getInt32(p + 20, true),
          blockedChid: dv.getInt32(p + 24, true),
          frames,
        });
        break;
      }
      case NFL_REC_END: {
        if (len < NFL_END_BYTES) throw new NflError("BAD_RECORD", pos, `END record of ${len} bytes is shorter than ${NFL_END_BYTES}`);
        end = {
          ticks: Number(dv.getBigUint64(p, true)),
          samples: Number(dv.getBigUint64(p + 8, true)),
          dropped: Number(dv.getBigUint64(p + 16, true)),
          elapsedNs: Number(dv.getBigUint64(p + 24, true)),
          samplerCpuNs: Number(dv.getBigUint64(p + 32, true)),
        };
        break;
      }
      default:
        skippedRecords++;
    }
    pos = recEnd;
  }

  return { header, modules, threads, servers, samples, end, truncated: partialTail || end === null, skippedRecords };
}
