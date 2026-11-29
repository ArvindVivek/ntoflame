// Shared host types (frozen contract, 2026-11-28).
//
// Pipeline: nfl-read.ts turns bytes into an NflFile; symbolize.ts turns an
// NflFile into a Profile (names resolved, wait leaves appended); fold, svg,
// speedscope, report, diff and explain read only the Profile. A Profile is
// plain JSON (no bigint, no Map) so `ntoflame symbolize` can save it as
// FILE.sym.json and every later command can load it back unchanged.

// ---- Raw stream (nfl-read.ts) -------------------------------------------

export interface NflHeader {
  version: number;
  mode: number; // NFL_MODE_*
  pid: number;
  hz: number;
  startNs: bigint; // CLOCK_REALTIME at start
  jitterPct: number;
  ncpu: number;
  flags: number; // NFL_HF_*
  seed: number;
}

export interface ModuleRec {
  vaddr: bigint;
  size: bigint;
  fileOffset: bigint;
  prot: number;
  buildId: string; // 40 lowercase hex chars; "" when all 20 bytes are zero
  path: string;
}

export interface SampleRec {
  tNs: number; // ns since start (u64 in the file; < 2^53 for any real run)
  tid: number;
  state: number; // NFL_ST_*
  flags: number; // NFL_SF_*
  priority: number;
  lastCpu: number;
  blockedPid: number; // -1 when not blocked on a server
  blockedChid: number;
  frames: bigint[]; // frames[0] is the ip, then return addresses, innermost first
}

export interface EndRec {
  ticks: number;
  samples: number;
  dropped: number;
  elapsedNs: number;
  samplerCpuNs: number;
}

export interface NflFile {
  header: NflHeader;
  modules: ModuleRec[]; // in file order
  threads: Map<number, string>; // tid -> name
  servers: Map<number, string>; // pid -> name
  samples: SampleRec[]; // in file order
  end: EndRec | null;
  truncated: boolean; // no END record, or a partial record at the tail
  skippedRecords: number; // unknown record types skipped by length
}

export type NflErrorCode = "BAD_MAGIC" | "BAD_VERSION" | "SHORT_HEADER" | "BAD_RECORD";

// ---- Symbolized profile (symbolize.ts) ----------------------------------

export type FrameKind = "func" | "unresolved" | "leaf";

export interface FrameInfo {
  name: string; // "spin_a", "libc.so.6+0x1a2f", or a leaf label "[REPLY: waiting on fs-sim]"
  module: string; // basename of the module path; "" for leaves and unknown addresses
  kind: FrameKind;
}

export type ModuleStatus = "ok" | "missing" | "mismatch" | "forced" | "nobuildid";

export interface ModuleResolution {
  path: string; // path as recorded on the target
  file: string | null; // local ELF used, or null
  status: ModuleStatus;
}

export interface ProfileSample {
  t: number; // ns since start
  tid: number;
  state: number; // NFL_ST_*
  flags: number; // NFL_SF_*
  cpu: number;
  stack: number[]; // indices into Profile.frames, OUTERMOST FIRST; the leaf label, if any, is last
}

export interface Profile {
  format: "ntoflame-profile/1";
  source: string; // file name the profile came from
  pid: number;
  mode: "wall" | "cpu";
  hz: number;
  jitterPct: number;
  ncpu: number;
  headerFlags: number;
  seed: number;
  threads: Record<string, string>; // tid -> name
  servers: Record<string, string>; // pid -> name
  modules: ModuleResolution[];
  frames: FrameInfo[]; // deduplicated by (name, module, kind)
  samples: ProfileSample[];
  end: EndRec | null;
  truncated: boolean;
}

// ---- Statistics (stats.ts) ----------------------------------------------

export interface Interval {
  lo: number;
  hi: number;
}

export interface Estimate extends Interval {
  est: number;
}

// ---- Report (report.ts) -------------------------------------------------

export interface FunctionRow {
  name: string;
  module: string;
  self: number; // samples where this frame is the top real (non-leaf) frame
  total: number; // samples whose stack contains this frame at least once
  selfShare: Estimate; // share of all samples, Wilson 95%
  totalShare: Estimate;
}

export interface WaitRow {
  label: string; // the leaf label
  caller: string; // the frame just above the leaf ("" if none)
  samples: number;
  share: Estimate;
}

export interface StateRow {
  state: string; // STATE_NAMES entry
  samples: number;
  share: Estimate;
}

export interface ThreadRow {
  tid: number;
  name: string;
  samples: number;
}

export interface ReportData {
  source: string;
  mode: "wall" | "cpu";
  pid: number;
  hz: number;
  samples: number;
  durationS: number; // from END elapsed, else last sample time
  truncated: boolean;
  dropped: number;
  dropShare: number; // dropped / (ticks + dropped), 0 when unknown
  samplerCpuShare: number; // sampler CPU / elapsed, as a share of one CPU; 0 when unknown
  flagCounts: { held: number; reused: number; truncated: number; bridged: number; scanned: number; ipinval: number };
  threads: ThreadRow[]; // by samples, descending
  states: StateRow[]; // by samples, descending
  topSelf: FunctionRow[]; // by self, descending
  topTotal: FunctionRow[]; // by total, descending
  waits: WaitRow[]; // by samples, descending
  modules: ModuleResolution[];
  warnings: string[]; // plain-English notes: truncated run, drops, missing symbols
}

// ---- Diff (diff.ts) -----------------------------------------------------

export interface DiffRow {
  name: string;
  module: string;
  before: number; // total share in A
  after: number; // total share in B
  change: Estimate; // after - before, bootstrap 95%
  significant: boolean; // interval excludes zero
}

export interface DiffData {
  a: string;
  b: string;
  samplesA: number;
  samplesB: number;
  resamples: number;
  seed: number;
  rows: DiffRow[]; // significant first, then by |change.est| descending
}
