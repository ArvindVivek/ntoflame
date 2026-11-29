// A small hand-built report and folded stacks, shared by the explain tests.
// The recorded reply under tests/fixtures/ai/ was written for exactly this input.
import type { Estimate, FunctionRow, ReportData } from "../../../host/src/types.ts";

const est = (e: number, lo: number, hi: number): Estimate => ({ est: e, lo, hi });

const fn = (name: string, module: string, self: number, total: number, selfShare: Estimate, totalShare: Estimate): FunctionRow => ({
  name,
  module,
  self,
  total,
  selfShare,
  totalShare,
});

export const sampleReport: ReportData = {
  source: "tally.nfl",
  mode: "wall",
  pid: 4242,
  hz: 499,
  samples: 1000,
  durationS: 2.0,
  truncated: false,
  dropped: 3,
  dropShare: 0.003,
  samplerCpuShare: 0.04,
  flagCounts: { held: 900, reused: 80, truncated: 0, bridged: 0, scanned: 0, ipinval: 0 },
  threads: [
    { tid: 1, name: "main", samples: 700 },
    { tid: 2, name: "worker", samples: 300 },
  ],
  states: [
    { state: "RUNNING", share: est(0.68, 0.65, 0.71), samples: 680 },
    { state: "REPLY", share: est(0.32, 0.29, 0.35), samples: 320 },
  ],
  topSelf: [
    fn("parse_line", "tally", 412, 550, est(0.412, 0.382, 0.443), est(0.55, 0.519, 0.581)),
    fn("spin_a", "tally", 120, 120, est(0.12, 0.101, 0.142), est(0.12, 0.101, 0.142)),
    fn("hash_key", "tally", 80, 95, est(0.08, 0.065, 0.099), est(0.095, 0.078, 0.115)),
  ],
  topTotal: [
    fn("main", "tally", 0, 1000, est(0, 0, 0.004), est(1, 0.996, 1)),
    fn("parse_line", "tally", 412, 550, est(0.412, 0.382, 0.443), est(0.55, 0.519, 0.581)),
    fn("read_record", "tally", 20, 340, est(0.02, 0.013, 0.031), est(0.34, 0.311, 0.37)),
  ],
  waits: [{ label: "[REPLY: waiting on fs-sim]", caller: "read_record", samples: 320, share: est(0.32, 0.29, 0.35) }],
  modules: [],
  warnings: [],
};

export const sampleFolded = [
  "main;parse_line 412",
  "main;read_record;[REPLY: waiting on fs-sim] 320",
  "main;spin_a 120",
  "main;hash_key 80",
  "main;read_record 20",
  "",
].join("\n");
