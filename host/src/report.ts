// Turns a symbolized Profile into numbers with honest 95% intervals, and renders them as a
// plain-English terminal report.
import {
  NFL_SF_BRIDGED,
  NFL_SF_HELD,
  NFL_SF_IPINVAL,
  NFL_SF_REUSED,
  NFL_SF_SCANNED,
  NFL_SF_TRUNCATED,
  STATE_NAMES,
} from "./format.ts";
import { wilson } from "./stats.ts";
import { safeText } from "./text.ts";
import type {
  Estimate,
  FunctionRow,
  Profile,
  ReportData,
  StateRow,
  ThreadRow,
  WaitRow,
} from "./types.ts";

// Drops above this share of ticks are worth a warning: a few lost ticks do not bias the shares,
// but 1% or more means the sampler was starved and the run deserves a second look.
const DROP_WARN_SHARE = 0.01;
const DEFAULT_TOP = 20;

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Highest count first; ties by name then module so output is stable.
function byCountThenName(count: (x: FunctionRow) => number): (a: FunctionRow, b: FunctionRow) => number {
  return (a, b) => count(b) - count(a) || cmp(a.name, b.name) || cmp(a.module, b.module);
}

export function report(profile: Profile, opts: { top?: number } = {}): ReportData {
  const top = opts.top ?? DEFAULT_TOP;
  const n = profile.samples.length;
  const { frames } = profile;

  // Frame index -> function key. Only "func" and "unresolved" frames count as functions.
  const keyOfFrame: Array<string | null> = frames.map((f) =>
    f.kind === "leaf" ? null : `${f.name}\0${f.module}`,
  );
  const fn = new Map<string, { name: string; module: string; self: number; total: number }>();
  const entry = (frame: number) => {
    const f = frames[frame]!;
    const key = keyOfFrame[frame]!;
    let e = fn.get(key);
    if (!e) {
      e = { name: f.name, module: f.module, self: 0, total: 0 };
      fn.set(key, e);
    }
    return e;
  };

  const waits = new Map<string, { label: string; caller: string; samples: number }>();
  const stateCounts = new Array<number>(STATE_NAMES.length).fill(0);
  const threadCounts = new Map<number, number>();
  const flagCounts = { held: 0, reused: 0, truncated: 0, bridged: 0, scanned: 0, ipinval: 0 };
  let lastT = 0;

  for (const s of profile.samples) {
    if (s.t > lastT) lastT = s.t;
    stateCounts[s.state] = (stateCounts[s.state] ?? 0) + 1;
    threadCounts.set(s.tid, (threadCounts.get(s.tid) ?? 0) + 1);
    if (s.flags & NFL_SF_HELD) flagCounts.held++;
    if (s.flags & NFL_SF_REUSED) flagCounts.reused++;
    if (s.flags & NFL_SF_TRUNCATED) flagCounts.truncated++;
    if (s.flags & NFL_SF_BRIDGED) flagCounts.bridged++;
    if (s.flags & NFL_SF_SCANNED) flagCounts.scanned++;
    if (s.flags & NFL_SF_IPINVAL) flagCounts.ipinval++;

    // Total counts a function once per sample even when it recurses.
    const seen = new Set<string>();
    let selfFrame = -1;
    for (const fi of s.stack) {
      const key = keyOfFrame[fi];
      if (key == null) continue;
      selfFrame = fi;
      if (!seen.has(key)) {
        seen.add(key);
        entry(fi).total++;
      }
    }
    if (selfFrame >= 0) entry(selfFrame).self++;

    const leafIdx = s.stack.length - 1;
    const leaf = leafIdx >= 0 ? frames[s.stack[leafIdx]!] : undefined;
    if (leaf && leaf.kind === "leaf") {
      const before = leafIdx > 0 ? frames[s.stack[leafIdx - 1]!] : undefined;
      const caller = before?.name ?? "";
      const key = `${leaf.name}\0${caller}`;
      const w = waits.get(key);
      if (w) w.samples++;
      else waits.set(key, { label: leaf.name, caller, samples: 1 });
    }
  }

  const row = (e: { name: string; module: string; self: number; total: number }): FunctionRow => ({
    name: e.name,
    module: e.module,
    self: e.self,
    total: e.total,
    selfShare: wilson(e.self, n),
    totalShare: wilson(e.total, n),
  });
  const all = [...fn.values()].map(row);
  const topSelf = all.filter((r) => r.self > 0).sort(byCountThenName((r) => r.self)).slice(0, top);
  const topTotal = all.filter((r) => r.total > 0).sort(byCountThenName((r) => r.total)).slice(0, top);

  const waitRows: WaitRow[] = [...waits.values()]
    .map((w) => ({ label: w.label, caller: w.caller, samples: w.samples, share: wilson(w.samples, n) }))
    .sort((a, b) => b.samples - a.samples || cmp(a.label, b.label) || cmp(a.caller, b.caller))
    .slice(0, top);

  const states: StateRow[] = stateCounts
    .map((count, i) => ({ state: STATE_NAMES[i] ?? `STATE ${i}`, samples: count, share: wilson(count, n) }))
    .filter((r) => r.samples > 0)
    .sort((a, b) => b.samples - a.samples || cmp(a.state, b.state));

  const threads: ThreadRow[] = [...threadCounts.entries()]
    .map(([tid, samples]) => ({ tid, name: profile.threads[String(tid)] ?? `thread ${tid}`, samples }))
    .sort((a, b) => b.samples - a.samples || a.tid - b.tid);

  const end = profile.end;
  const durationS = end ? end.elapsedNs / 1e9 : lastT / 1e9;
  const dropped = end?.dropped ?? 0;
  const tickBase = end ? end.ticks + end.dropped : 0;
  const dropShare = tickBase > 0 ? dropped / tickBase : 0;
  const samplerCpuShare = end && end.elapsedNs > 0 ? end.samplerCpuNs / end.elapsedNs : 0;

  return {
    source: profile.source,
    mode: profile.mode,
    pid: profile.pid,
    hz: profile.hz,
    samples: n,
    durationS,
    truncated: profile.truncated,
    dropped,
    dropShare,
    samplerCpuShare,
    flagCounts,
    threads,
    states,
    topSelf,
    topTotal,
    waits: waitRows,
    modules: profile.modules,
    warnings: warningsFor(profile, dropped, dropShare, tickBase),
  };
}

function warningsFor(profile: Profile, dropped: number, dropShare: number, tickBase: number): string[] {
  const out: string[] = [];
  if (profile.truncated) {
    out.push("The run did not finish cleanly, so the end of the recording may be missing.");
  }
  if (dropShare > DROP_WARN_SHARE) {
    out.push(
      `${dropped.toLocaleString("en-US")} of ${tickBase.toLocaleString("en-US")} sampling ticks ` +
        `(${(dropShare * 100).toFixed(1)}%) were dropped, so the numbers below rest on fewer samples than planned.`,
    );
  }
  for (const m of profile.modules) {
    const name = basename(m.path);
    if (m.status === "missing") out.push(`No symbols for ${name}, frames show as offsets.`);
    else if (m.status === "mismatch" || m.status === "forced") {
      out.push(`${name} did not match the build on the target, so its function names may be wrong.`);
    } else if (m.status === "nobuildid") {
      out.push(`${name} has no build ID, so it could not be checked against the build on the target.`);
    }
  }
  if (profile.mode === "cpu") {
    out.push("This run counts only time on the CPU, so time spent blocked or waiting is not shown.");
  }
  return out;
}

// ---- Text rendering ------------------------------------------------------------------

const WIDTH = 100;

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

function pctRange(e: Estimate): string {
  return `${pct(e.est).padStart(6)} (${(e.lo * 100).toFixed(1)} to ${(e.hi * 100).toFixed(1)})`;
}

function count(x: number): string {
  return x.toLocaleString("en-US");
}

function clip(s: string, width: number): string {
  return s.length <= width ? s : `${s.slice(0, Math.max(0, width - 3))}...`;
}

// Greedy word wrap with a hanging indent.
function wrap(text: string, indent: string, hanging: string): string[] {
  const lines: string[] = [];
  let line = indent;
  let fresh = true;
  for (const word of text.split(/\s+/)) {
    if (!fresh && line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = hanging + word;
    } else {
      line += (fresh ? "" : " ") + word;
    }
    fresh = false;
  }
  lines.push(line);
  return lines;
}

function section(title: string): string[] {
  return ["", title, "-".repeat(title.length)];
}

function fnLabel(name: string, module: string): string {
  return safeText(module ? `${name}  (${module})` : name);
}

function functionTable(rows: FunctionRow[], pick: (r: FunctionRow) => Estimate): string[] {
  if (rows.length === 0) return ["  Nothing to show."];
  const cells = rows.map((r) => pctRange(pick(r)));
  const w = Math.max(...cells.map((c) => c.length));
  return rows.map((r, i) => `  ${cells[i]!.padEnd(w)}  ${clip(fnLabel(r.name, r.module), WIDTH - 4 - w)}`);
}

export function renderReportText(r: ReportData): string {
  const out: string[] = [];
  const title = `ntoflame report for ${safeText(r.source)}`;
  out.push(title, "=".repeat(Math.min(title.length, WIDTH)));

  out.push(...section("What was recorded"));
  const modeText =
    r.mode === "wall"
      ? "wall-clock mode (counts time spent waiting as well as time spent running)"
      : "CPU mode (counts only time spent running)";
  out.push(`  Process       pid ${r.pid}, ${modeText}`);
  out.push(`  Length        ${r.durationS.toFixed(1)} seconds, ${count(r.samples)} samples at about ${r.hz} per second`);
  out.push(`  Run finished  ${r.truncated ? "no, the end of the recording is missing" : "yes, cleanly"}`);
  // A cut-off run has no end summary, and then drops and sampler cost are zero because unknown.
  const noSummary = r.truncated && r.dropped === 0 && r.samplerCpuShare === 0;
  if (noSummary) {
    out.push("  Dropped       not known (the recording has no end summary)");
    out.push("  Sampler cost  not known (the recording has no end summary)");
  } else {
    out.push(`  Dropped       ${count(r.dropped)} ticks (${pct(r.dropShare)} of all ticks; a tick is one planned sample)`);
    out.push(`  Sampler cost  the sampler itself used ${pct(r.samplerCpuShare)} of one CPU`);
  }
  const fc = r.flagCounts;
  const notes: Array<[number, string]> = [
    [fc.truncated, "had a stack cut short, so outer callers may be missing"],
    [fc.ipinval, "had no usable stack because the thread's instruction address was invalid"],
    [fc.bridged, "had one caller guessed from the top of the stack (used for leaf functions)"],
    [fc.scanned, "were rebuilt by scanning the stack, so they are approximate"],
    [fc.held, "were taken while the thread was paused briefly, for an exact read"],
    [fc.reused, "reused the previous stack because the thread was still blocked in the same place"],
  ];
  for (const [num, text] of notes) {
    if (num > 0) out.push(...wrap(`${count(num)} samples ${text}.`, "  Stack note    ", "                "));
  }

  out.push(...section("How to read the numbers"));
  out.push(
    ...wrap(
      "Every percentage is a share of all samples. The two numbers in brackets are the 95% range: " +
        "if the program were recorded again, the true share would fall inside this range about 19 times out of 20. " +
        "A wide range means too few samples to be sure.",
      "  ",
      "  ",
    ),
  );

  out.push(...section("Where time goes, counting everything a function calls"));
  out.push(...wrap("Share of samples where the function was anywhere on the stack, including time in functions it called.", "  ", "  "));
  out.push(...functionTable(r.topTotal, (x) => x.totalShare));

  out.push(...section("Where time goes, inside the function itself"));
  out.push(...wrap("Share of samples where the function was the one running or waiting, not something it called.", "  ", "  "));
  out.push(...functionTable(r.topSelf, (x) => x.selfShare));

  out.push(...section("Time spent waiting"));
  if (r.waits.length === 0) {
    out.push(r.mode === "cpu" ? "  Not recorded in CPU mode." : "  No waiting was recorded.");
  } else {
    out.push(...wrap("Share of samples where a thread was blocked, and the function that was waiting.", "  ", "  "));
    const cells = r.waits.map((w) => pctRange(w.share));
    const cw = Math.max(...cells.map((c) => c.length));
    r.waits.forEach((w, i) => {
      const where = safeText(w.caller ? `${w.label}  in ${w.caller}` : w.label);
      out.push(`  ${cells[i]!.padEnd(cw)}  ${clip(where, WIDTH - 4 - cw)}`);
    });
  }

  out.push(...section("What the threads were doing"));
  out.push(...wrap("Share of samples spent in each thread state; RUNNING means on the CPU.", "  ", "  "));
  const sCells = r.states.map((s) => pctRange(s.share));
  const nameW = Math.max(0, ...r.states.map((s) => s.state.length));
  r.states.forEach((s, i) => out.push(`  ${s.state.padEnd(nameW)}  ${sCells[i]!}`));

  out.push(...section("Threads"));
  out.push(...wrap("Samples taken from each thread.", "  ", "  "));
  const tidW = Math.max(0, ...r.threads.map((t) => String(t.tid).length));
  const cntW = Math.max(0, ...r.threads.map((t) => count(t.samples).length));
  for (const t of r.threads) {
    const share = r.samples > 0 ? t.samples / r.samples : 0;
    out.push(
      `  ${String(t.tid).padStart(tidW)}  ${count(t.samples).padStart(cntW)} samples  ${pct(share).padStart(6)}  ${clip(safeText(t.name), WIDTH - 24 - tidW - cntW)}`,
    );
  }

  if (r.warnings.length > 0) {
    out.push(...section("Things to know"));
    for (const w of r.warnings) out.push(...wrap(safeText(w), "  - ", "    "));
  }

  // Backstop: no line of the report ever carries a raw control character.
  return out.map(safeText).join("\n") + "\n";
}
