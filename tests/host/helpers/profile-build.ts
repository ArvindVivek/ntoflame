// Builds a symbolized Profile from compact stack specs, for tests of report, diff and anything
// else that reads a Profile.
//
//   const p = buildProfile([
//     ...repeat(70, ["main", "worker_main", "spin_a"]),
//     ...repeat(30, ["main", "worker_main", "spin_b"]),
//     ...repeat(5, ["main", "worker_main", "[SEM: waiting on a semaphore]"], { state: NFL_ST_SEM }),
//   ]);
//
// Stack specs list frame names outermost first. A name may carry a module as "name@module.so";
// without one the module is "app". A name starting with "[" is a leaf label (kind "leaf", module
// ""), and a name ending in "+0x<hex>" is an unresolved address (kind "unresolved").
// Frames are deduplicated by (name, module, kind), like the real symbolizer does.
import { NFL_ST_RUNNING } from "../../../host/src/format.ts";
import type { EndRec, FrameInfo, ModuleResolution, Profile, ProfileSample } from "../../../host/src/types.ts";

export interface SampleSpec {
  stack: readonly string[];
  state?: number; // NFL_ST_*; default RUNNING
  tid?: number; // default 1
  flags?: number; // NFL_SF_*; default 0
  t?: number; // ns since start; default index * (1e9 / hz)
}

export interface BuildOpts {
  source?: string; // default "test.nfl"
  mode?: "wall" | "cpu"; // default "wall"
  hz?: number; // default 100
  pid?: number; // default 100
  threads?: Record<string, string>; // tid -> name; default {"1": "main"}
  modules?: ModuleResolution[];
  // END record. Default: no drops, elapsed = samples / hz, sampler CPU 0.
  // Pass null for a run with no END record (also sets truncated unless overridden).
  end?: Partial<EndRec> | null;
  truncated?: boolean;
}

/** `n` copies of one sample spec: `repeat(70, ["main", "spin_a"])`. */
export function repeat(n: number, stack: readonly string[], rest: Omit<SampleSpec, "stack"> = {}): SampleSpec[] {
  return Array.from({ length: n }, () => ({ stack, ...rest }));
}

function frameFor(spec: string): FrameInfo {
  if (spec.startsWith("[")) return { name: spec, module: "", kind: "leaf" };
  const at = spec.indexOf("@");
  const name = at >= 0 ? spec.slice(0, at) : spec;
  const module = at >= 0 ? spec.slice(at + 1) : "app";
  return { name, module, kind: /\+0x[0-9a-f]+$/.test(name) ? "unresolved" : "func" };
}

export function buildProfile(specs: readonly SampleSpec[], opts: BuildOpts = {}): Profile {
  const hz = opts.hz ?? 100;
  const frames: FrameInfo[] = [];
  const index = new Map<string, number>();
  const idOf = (spec: string): number => {
    const f = frameFor(spec);
    const key = `${f.kind}\0${f.module}\0${f.name}`;
    let i = index.get(key);
    if (i === undefined) {
      i = frames.length;
      frames.push(f);
      index.set(key, i);
    }
    return i;
  };
  const period = 1e9 / hz;
  const samples: ProfileSample[] = specs.map((s, i) => ({
    t: s.t ?? Math.round(i * period),
    tid: s.tid ?? 1,
    state: s.state ?? NFL_ST_RUNNING,
    flags: s.flags ?? 0,
    cpu: 0,
    stack: s.stack.map(idOf),
  }));
  const end: EndRec | null =
    opts.end === null
      ? null
      : {
          ticks: samples.length,
          samples: samples.length,
          dropped: 0,
          elapsedNs: Math.round(samples.length * period),
          samplerCpuNs: 0,
          ...opts.end,
        };
  return {
    format: "ntoflame-profile/1",
    source: opts.source ?? "test.nfl",
    pid: opts.pid ?? 100,
    mode: opts.mode ?? "wall",
    hz,
    jitterPct: 0,
    ncpu: 1,
    headerFlags: 0,
    seed: 1,
    threads: opts.threads ?? { "1": "main" },
    servers: {},
    modules: opts.modules ?? [],
    frames,
    samples,
    end,
    truncated: opts.truncated ?? end === null,
  };
}
