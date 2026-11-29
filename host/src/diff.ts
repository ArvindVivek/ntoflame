// Compares two profiles function by function. A change is flagged only when the bootstrap
// interval of the share difference excludes zero.
import { bootstrapDiff } from "./stats.ts";
import { safeText } from "./text.ts";
import type { DiffData, DiffRow, Profile } from "./types.ts";

// Below 1% of samples in both runs, a function has too few samples for an interval to mean much
// (at 5,000 samples that is under 50), and listing hundreds of tiny rows would bury the real changes.
const DEFAULT_MIN_SHARE = 0.01;
const DEFAULT_RESAMPLES = 2000;
const DEFAULT_SEED = 1;

interface FnSamples {
  name: string;
  module: string;
  at: number[]; // indices of samples whose stack contains the function (once each)
}

// Function key -> the samples that contain it. Leaf labels are not functions.
function indexFunctions(p: Profile): Map<string, FnSamples> {
  const keys = p.frames.map((f) => (f.kind === "leaf" ? null : `${f.name}\0${f.module}`));
  const out = new Map<string, FnSamples>();
  p.samples.forEach((s, i) => {
    const seen = new Set<string>();
    for (const fi of s.stack) {
      const key = keys[fi];
      if (key == null || seen.has(key)) continue;
      seen.add(key);
      let e = out.get(key);
      if (!e) {
        const f = p.frames[fi]!;
        e = { name: f.name, module: f.module, at: [] };
        out.set(key, e);
      }
      e.at.push(i);
    }
  });
  return out;
}

function indicators(n: number, at: readonly number[] | undefined): Uint8Array {
  const out = new Uint8Array(n);
  if (at) for (const i of at) out[i] = 1;
  return out;
}

export function diff(
  a: Profile,
  b: Profile,
  opts: { resamples?: number; seed?: number; minShare?: number } = {},
): DiffData {
  const resamples = opts.resamples ?? DEFAULT_RESAMPLES;
  const seed = opts.seed ?? DEFAULT_SEED;
  const minShare = opts.minShare ?? DEFAULT_MIN_SHARE;
  const na = a.samples.length;
  const nb = b.samples.length;
  const fa = indexFunctions(a);
  const fb = indexFunctions(b);

  const rows: DiffRow[] = [];
  for (const key of new Set([...fa.keys(), ...fb.keys()])) {
    const ea = fa.get(key);
    const eb = fb.get(key);
    const before = na > 0 ? (ea?.at.length ?? 0) / na : 0;
    const after = nb > 0 ? (eb?.at.length ?? 0) / nb : 0;
    if (before < minShare && after < minShare) continue;
    const change = bootstrapDiff(indicators(na, ea?.at), indicators(nb, eb?.at), { resamples, seed });
    const src = (eb ?? ea)!;
    rows.push({
      name: src.name,
      module: src.module,
      before,
      after,
      change,
      significant: change.lo > 0 || change.hi < 0,
    });
  }

  rows.sort(
    (x, y) =>
      Number(y.significant) - Number(x.significant) ||
      Math.abs(y.change.est) - Math.abs(x.change.est) ||
      (x.name < y.name ? -1 : x.name > y.name ? 1 : 0) ||
      (x.module < y.module ? -1 : x.module > y.module ? 1 : 0),
  );

  return { a: a.source, b: b.source, samplesA: na, samplesB: nb, resamples, seed, rows };
}

// ---- Text rendering ------------------------------------------------------------------

const WIDTH = 100;

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

// Signed change in percentage points with its 95% range, e.g. "-20.0 points (-22.1 to -17.9)".
function signed(x: number): string {
  const v = (x * 100).toFixed(1);
  return x > 0 && v !== "0.0" ? `+${v}` : v;
}

function changeText(r: DiffRow): string {
  return `${signed(r.change.est)} points (${signed(r.change.lo)} to ${signed(r.change.hi)})`;
}

function wrap(text: string): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function clip(s: string, width: number): string {
  return s.length <= width ? s : `${s.slice(0, Math.max(0, width - 3))}...`;
}

export function renderDiffText(d: DiffData): string {
  const out: string[] = [];
  const title = `ntoflame diff: ${d.a} -> ${d.b}`;
  out.push(title, "=".repeat(Math.min(title.length, WIDTH)), "");
  out.push(`Before: ${d.a}, ${d.samplesA.toLocaleString("en-US")} samples.`);
  out.push(`After:  ${d.b}, ${d.samplesB.toLocaleString("en-US")} samples.`, "");
  out.push(
    ...wrap(
      "Each percentage is the share of samples where the function was anywhere on the stack, including " +
        "time in functions it called. Change is after minus before, in percentage points, with a 95% range " +
        "in brackets. A function is marked \"changed\" only when that range stays clear of zero; otherwise " +
        "the difference could be chance, and it is marked \"no clear change\". " +
        `Ranges come from ${d.resamples.toLocaleString("en-US")} resamples with seed ${d.seed}, ` +
        "so the same two files always give the same answer.",
    ),
    "",
  );

  if (d.rows.length === 0) {
    out.push("No function reaches 1% of the samples in either run, so there is nothing to compare.");
    return out.map(safeText).join("\n") + "\n";
  }

  const changed = d.rows.filter((r) => r.significant).length;
  out.push(`${changed} of ${d.rows.length} functions changed clearly.`, "");

  const verdicts = d.rows.map((r) =>
    r.significant ? (r.change.est > 0 ? "changed, up" : "changed, down") : "no clear change",
  );
  const vw = Math.max(...verdicts.map((v) => v.length));
  const bw = Math.max(...d.rows.map((r) => pct(r.before).length));
  const aw = Math.max(...d.rows.map((r) => pct(r.after).length));
  const cells = d.rows.map(changeText);
  const cw = Math.max(...cells.map((c) => c.length));
  out.push(
    `${"Verdict".padEnd(vw)}  ${"Before".padStart(bw)}  ${"After".padStart(aw)}  ${"Change".padEnd(cw)}  Function`,
  );
  d.rows.forEach((r, i) => {
    const label = safeText(r.module ? `${r.name}  (${r.module})` : r.name);
    const head =
      `${verdicts[i]!.padEnd(vw)}  ${pct(r.before).padStart(bw)}  ${pct(r.after).padStart(aw)}  ` +
      `${cells[i]!.padEnd(cw)}  `;
    out.push(head + clip(label, Math.max(10, WIDTH - head.length)));
  });
  // Names come from the target: no line carries a raw control character.
  return out.map(safeText).join("\n") + "\n";
}
