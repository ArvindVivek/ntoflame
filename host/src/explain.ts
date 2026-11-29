// `ntoflame explain`: turn a profile report into a few ranked suggestions, then
// check each one against the report before showing it. A suggestion is kept
// only if it names something the report really contains and quotes its share
// correctly; anything else is shown in a "left out" list with the reason.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { AiError, complete } from "./ai/client.ts";
import type { AiOptions } from "./ai/client.ts";
import { safeText } from "./text.ts";
import type { Estimate, FunctionRow, ReportData } from "./types.ts";

export interface Suggestion {
  function: string;
  share: number; // percent, as the report gives it
  kind: "cpu" | "wait";
  why: string;
  try: string;
}

export interface Dropped {
  s: Suggestion;
  reason: string;
}

export interface ExplainResult {
  promptId: string;
  model: string;
  origin: string;
  kept: Suggestion[];
  dropped: Dropped[];
}

const MAX_SUGGESTIONS = 5;
// A quoted share may be this far off the report's number (percentage points).
// It absorbs the model rounding 41.24 to 41 without letting a wrong number through.
const SHARE_TOLERANCE = 1;
// The tables in the input are short on purpose: rows below the top few are
// noise for this task and cost tokens.
const TABLE_ROWS = 15;
const WAIT_ROWS = 10;
const THREAD_ROWS = 8;

const promptPath = fileURLToPath(new URL("../prompts/explain.v1.md", import.meta.url));

// ---- Input ----------------------------------------------------------------

const pct = (n: number): string => (n * 100).toFixed(1);
const range = (e: Estimate): string => `[${pct(e.lo)}-${pct(e.hi)}]`;
const withInterval = (e: Estimate): string => `${pct(e.est)}% ${range(e)}`;

function functionLine(i: number, f: FunctionRow): string {
  const mod = f.module === "" ? "" : ` (${f.module})`;
  return `${i + 1}. ${f.name}${mod}: self ${withInterval(f.selfShare)}, total ${withInterval(f.totalShare)}`;
}

// Text report plus the most frequent folded stacks. Only names, counts and
// shares go out: never binaries or source.
export function buildExplainInput(r: ReportData, folded: string, opts: { maxFoldedLines?: number } = {}): string {
  // The hot stacks carry the signal; the long tail of one-sample stacks only
  // adds cost. 200 lines is a few thousand tokens.
  const maxLines = opts.maxFoldedLines ?? 200;
  const out: string[] = [];
  out.push(`Profile of ${r.source}`);
  out.push(`mode: ${r.mode === "wall" ? "wall clock (waiting threads are sampled too)" : "cpu (only running threads are sampled)"}`);
  out.push(`pid ${r.pid}, ${r.hz} Hz, ${r.samples} samples over ${r.durationS.toFixed(1)} s`);
  if (r.truncated) out.push("run was cut short (no clean end record)");
  out.push(`dropped ticks: ${r.dropped} (${pct(r.dropShare)}%), sampler cpu: ${pct(r.samplerCpuShare)}% of one cpu`);

  if (r.states.length > 0) {
    out.push("", "Thread states (share of samples):");
    for (const s of r.states) out.push(`- ${s.state}: ${withInterval(s.share)}`);
  }
  if (r.threads.length > 0) {
    out.push("", "Threads (samples):");
    for (const t of r.threads.slice(0, THREAD_ROWS)) out.push(`- ${t.name === "" ? `tid ${t.tid}` : t.name}: ${t.samples}`);
  }

  out.push("", "Top functions by self share:");
  r.topSelf.slice(0, TABLE_ROWS).forEach((f, i) => out.push(functionLine(i, f)));
  out.push("", "Top functions by total share:");
  r.topTotal.slice(0, TABLE_ROWS).forEach((f, i) => out.push(functionLine(i, f)));

  out.push("", "Wait leaves (time blocked in QNX message passing, not CPU):");
  if (r.waits.length === 0) out.push("(none)");
  r.waits.slice(0, WAIT_ROWS).forEach((w, i) => {
    const caller = w.caller === "" ? "" : `, caller ${w.caller}`;
    out.push(`${i + 1}. ${w.label}${caller}: ${withInterval(w.share)} (${w.samples} samples)`);
  });

  if (r.warnings.length > 0) {
    out.push("", "Warnings:");
    for (const w of r.warnings) out.push(`- ${w}`);
  }

  const lines = folded.split("\n").filter((l) => l.trim() !== "");
  const count = (l: string): number => Number(/\s(\d+)\s*$/.exec(l)?.[1] ?? 0);
  const top = lines
    .map((l, i) => ({ l, i, n: count(l) }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, maxLines);
  out.push("", `Most frequent folded stacks (${top.length} of ${lines.length}; outermost first, then the sample count):`);
  for (const t of top) out.push(t.l);
  return out.join("\n") + "\n";
}

// ---- Reply ----------------------------------------------------------------

export function parseSuggestions(text: string): Suggestion[] {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1]! : text).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new AiError("BAD_RESPONSE", "The reply was not JSON, so no suggestions could be read from it.");
  }
  const list = (parsed as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(list)) {
    throw new AiError("BAD_RESPONSE", 'The reply had no "suggestions" list.');
  }
  const out: Suggestion[] = [];
  list.forEach((raw: unknown, i) => {
    const s = raw as Record<string, unknown> | null;
    const ok =
      s !== null &&
      typeof s === "object" &&
      typeof s.function === "string" &&
      s.function !== "" &&
      typeof s.share === "number" &&
      Number.isFinite(s.share) &&
      (s.kind === "cpu" || s.kind === "wait") &&
      typeof s.why === "string" &&
      typeof s.try === "string";
    if (!ok) {
      throw new AiError("BAD_RESPONSE", `Suggestion ${i + 1} is missing a field or has one of the wrong type.`);
    }
    out.push({ function: s.function as string, share: s.share as number, kind: s.kind as "cpu" | "wait", why: s.why as string, try: s.try as string });
  });
  return out.slice(0, MAX_SUGGESTIONS);
}

// ---- Check ----------------------------------------------------------------

// The epsilon keeps exactly 1.0 point inside: 0.412 * 100 is 41.19999999999999, not 41.2.
const near = (quoted: number, actual: number): boolean => Math.abs(quoted - actual) <= SHARE_TOLERANCE + 1e-9;
const fmt = (n: number): string => n.toFixed(1);

export function checkSuggestions(s: Suggestion[], r: ReportData): { kept: Suggestion[]; dropped: Dropped[] } {
  const kept: Suggestion[] = [];
  const dropped: Dropped[] = [];
  for (const sug of s) {
    const reason = problem(sug, r);
    if (reason === null) kept.push(sug);
    else dropped.push({ s: sug, reason });
  }
  return { kept, dropped };
}

// Returns why a suggestion fails the check, or null when it passes.
function problem(s: Suggestion, r: ReportData): string | null {
  if (s.kind === "cpu") {
    const rows = [...r.topSelf, ...r.topTotal].filter((f) => f.name === s.function);
    if (rows.length === 0) return `Not in the profile: "${s.function}" is not one of the functions in the report.`;
    const actual: number[] = [];
    for (const f of rows) actual.push(f.selfShare.est * 100, f.totalShare.est * 100);
    if (actual.some((a) => near(s.share, a))) return null;
    const f = rows[0]!;
    return `The report gives "${s.function}" ${fmt(f.selfShare.est * 100)}% self and ${fmt(f.totalShare.est * 100)}% total, not ${fmt(s.share)}%.`;
  }
  const rows = r.waits.filter((w) => w.label === s.function || w.caller === s.function);
  if (rows.length === 0) return `Not in the profile: "${s.function}" is not a wait label or a caller of a wait in the report.`;
  const actual = rows.map((w) => w.share.est * 100);
  if (actual.some((a) => near(s.share, a))) return null;
  return `The report gives the wait on "${s.function}" ${actual.map(fmt).join("% or ")}%, not ${fmt(s.share)}%.`;
}

// ---- Entry points ---------------------------------------------------------

export async function explain(r: ReportData, folded: string, opts: AiOptions = {}): Promise<ExplainResult> {
  const system = await readFile(promptPath, "utf8");
  const ai = await complete({ prompt: "explain", version: "v1", system, input: buildExplainInput(r, folded) }, opts);
  const { kept, dropped } = checkSuggestions(parseSuggestions(ai.text), r);
  return { promptId: ai.promptId, model: ai.model, origin: ai.origin, kept, dropped };
}

// The model's strings are one line each; its line breaks become spaces, and any
// other control character becomes a visible \xNN escape.
const oneLine = (s: string): string => safeText(s.replace(/[\r\n\t]+/g, " "));

export function renderExplain(res: ExplainResult): string {
  const out: string[] = [];
  out.push(`${safeText(res.promptId)} | ${safeText(res.model)} | ${res.origin === "replay" ? "recorded reply" : "live"}`);
  out.push("");
  if (res.kept.length === 0) {
    out.push("No suggestions passed the check against the report.");
  } else {
    out.push("Suggestions from Claude, most worthwhile first. The function and its share were checked");
    out.push("against the report; the Why and Try lines are Claude's ideas and were not checked.");
    res.kept.forEach((s, i) => {
      const what = s.kind === "wait" ? "waiting" : "cpu";
      out.push(
        "",
        `${i + 1}. ${oneLine(s.function)} (${fmt(s.share)}%, ${what}, checked against the report)`,
        `   Why (Claude, not checked): ${oneLine(s.why)}`,
        `   Try (Claude, not checked): ${oneLine(s.try)}`,
      );
    });
  }
  if (res.dropped.length > 0) {
    out.push("", "Left out (these did not match the report):");
    for (const d of res.dropped) out.push(`- ${oneLine(d.s.function)} (${fmt(d.s.share)}%): ${oneLine(d.reason)}`);
  }
  // Backstop: no line carries a raw control character.
  return out.map(safeText).join("\n") + "\n";
}
