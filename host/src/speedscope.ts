// speedscope file format writer. Spec:
// https://github.com/jlfwong/speedscope/blob/main/src/lib/file-format-spec.ts
import { threadLabel } from "./fold.ts";
import type { Profile } from "./types.ts";

export interface SpeedscopeFrame {
  name: string;
  file?: string;
}

export interface SpeedscopeProfile {
  type: "sampled";
  name: string;
  unit: "milliseconds";
  startValue: number;
  endValue: number;
  samples: number[][];
  weights: number[];
}

export interface SpeedscopeFile {
  $schema: "https://www.speedscope.app/file-format-schema.json";
  shared: { frames: SpeedscopeFrame[] };
  profiles: SpeedscopeProfile[];
  name: string;
  activeProfileIndex: number;
  exporter: string;
}

export function toSpeedscope(profile: Profile): SpeedscopeFile {
  const frames: SpeedscopeFrame[] = profile.frames.map((f) =>
    f.module === "" ? { name: f.name } : { name: f.name, file: f.module },
  );

  // Each sample stands for one tick period. hz of 0 would divide by zero; give weight 0.
  const weight = profile.hz > 0 ? 1000 / profile.hz : 0;

  const byTid = new Map<number, number[][]>();
  for (const s of profile.samples) {
    let list = byTid.get(s.tid);
    if (list === undefined) {
      list = [];
      byTid.set(s.tid, list);
    }
    list.push([...s.stack]);
  }

  const profiles: SpeedscopeProfile[] = [...byTid.keys()]
    .sort((a, b) => a - b)
    .map((tid) => {
      const samples = byTid.get(tid)!;
      const weights = samples.map(() => weight);
      return {
        type: "sampled",
        name: threadLabel(profile, tid),
        unit: "milliseconds",
        startValue: 0,
        endValue: weights.reduce((sum, w) => sum + w, 0),
        samples,
        weights,
      };
    });

  return {
    $schema: "https://www.speedscope.app/file-format-schema.json",
    shared: { frames },
    profiles,
    name: profile.source,
    activeProfileIndex: 0,
    exporter: "ntoflame",
  };
}
