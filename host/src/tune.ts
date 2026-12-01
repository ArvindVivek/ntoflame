// The tune loop (docs/design.md section 8, docs/tune.md).
//
// One session: an agent proposes one patch at a time to the files on an
// allowlist. Each patch is applied to a private copy, the frozen files are
// checked by hash, the copy is built, and the patched build is measured
// against the current one in alternating runs. A patch is kept only when a
// seeded bootstrap of median(baseline time) / median(patched time) has a 95%
// lower bound above the threshold, and every run printed the frozen input
// and output hashes.
//
// Nothing here knows about QNX: building and running go through a Runner
// (scripts/tune.ts has one for the local machine and one for a QNX target),
// and proposals come from an Agent (recorded replies, or the live API).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AiOptions, complete } from "./ai/client.ts";
import { bootstrapMedianRatio } from "./stats.ts";
import type { Estimate } from "./types.ts";

// ---- The frozen benchmark ----------------------------------------------------

export interface Frozen {
  allow: string[]; // files a patch may change
  frozen: string[]; // files checked by hash before every build
  sources: string[]; // what the compiler is given
  flags: string[];
  input_hash: string;
  output_hash: string;
}

export function loadFrozen(dir: string): Frozen {
  const f = JSON.parse(readFileSync(join(dir, "frozen.json"), "utf8")) as Frozen;
  for (const k of ["allow", "frozen", "sources", "flags"] as const) {
    if (!Array.isArray(f[k]) || f[k].some((x) => typeof x !== "string")) throw new Error(`frozen.json: "${k}" must be a list of names`);
  }
  for (const k of ["input_hash", "output_hash"] as const) {
    if (!/^[0-9a-f]{16}$/.test(f[k])) throw new Error(`frozen.json: "${k}" must be 16 hex digits`);
  }
  return f;
}

export const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

// ---- Proposals -----------------------------------------------------------------

export interface TuneEdit {
  file: string;
  old: string;
  new: string;
}

export interface Proposal {
  issue: string;
  why: string;
  edits: TuneEdit[];
}

// Strict: a reply that is not exactly the asked-for JSON is refused, not repaired.
export function parseProposal(text: string): Proposal {
  let v: unknown;
  try {
    v = JSON.parse(text.trim());
  } catch {
    throw new Error("the reply is not JSON");
  }
  const o = v as { issue?: unknown; why?: unknown; edits?: unknown } | null;
  if (o === null || typeof o !== "object" || typeof o.issue !== "string" || typeof o.why !== "string" || !Array.isArray(o.edits)) {
    throw new Error('the reply needs "issue", "why" and "edits"');
  }
  const edits: TuneEdit[] = [];
  for (const e of o.edits as unknown[]) {
    const x = e as Partial<TuneEdit> | null;
    if (x === null || typeof x !== "object" || typeof x.file !== "string" || typeof x.old !== "string" || typeof x.new !== "string") {
      throw new Error('each edit needs "file", "old" and "new"');
    }
    edits.push({ file: x.file, old: x.old, new: x.new });
  }
  return { issue: o.issue, why: o.why, edits };
}

export type Applied = { ok: true; files: Map<string, string> } | { ok: false; reason: string };

// Applies the edits to copies of the allowlisted files. `files` maps each
// allowlisted name to its current text; a name that is not a key is refused.
export function applyProposal(files: ReadonlyMap<string, string>, p: Proposal): Applied {
  if (p.edits.length === 0) return { ok: false, reason: "the proposal has no edits" };
  const out = new Map(files);
  for (const e of p.edits) {
    const cur = out.get(e.file);
    if (cur === undefined) return { ok: false, reason: `${e.file} is not on the allowlist` };
    if (e.old === "") return { ok: false, reason: `an edit to ${e.file} has an empty "old"` };
    const n = cur.split(e.old).length - 1;
    if (n !== 1) return { ok: false, reason: `the "old" text of an edit appears ${n} times in ${e.file}, not once` };
    out.set(e.file, cur.replace(e.old, () => e.new));
  }
  if ([...out].every(([k, v]) => files.get(k) === v)) return { ok: false, reason: "the edits change nothing" };
  return { ok: true, files: out };
}

// ---- Measuring -----------------------------------------------------------------

export interface RunOutput {
  inputHash: string;
  outputHash: string;
  timeNs: number;
}

// One line from demo/tally/bench.c.
export function parseBenchLine(s: string): RunOutput {
  const m = /input_hash=([0-9a-f]{16}) output_hash=([0-9a-f]{16}) time_ns=(\d+)/.exec(s);
  if (m === null) throw new Error(`not a benchmark line: ${JSON.stringify(s.slice(0, 120))}`);
  return { inputHash: m[1]!, outputHash: m[2]!, timeNs: Number(m[3]) };
}

export interface Runner {
  // Builds the source folder into a program and returns a handle for run().
  // Throws with the compiler's message when the build fails.
  build(srcDir: string, name: string): Promise<string>;
  run(program: string): Promise<RunOutput>;
}

export interface GateOptions {
  runs?: number; // per side, default 15
  seed?: number; // default 1
  resamples?: number; // default 10000
  threshold?: number; // default 1.05
}

export interface GateResult {
  accepted: boolean;
  reason: string;
  ratio: Estimate | null; // median(baseline) / median(patched)
  runs: number;
  baseNs: number[];
  patchedNs: number[];
}

// Baseline and patched runs alternate, so slow drift on the machine lands on both.
export async function gate(runner: Runner, base: string, patched: string, frozen: Frozen, opts: GateOptions = {}): Promise<GateResult> {
  const runs = opts.runs ?? 15;
  const threshold = opts.threshold ?? 1.05;
  const baseNs: number[] = [];
  const patchedNs: number[] = [];
  const fail = (reason: string): GateResult => ({ accepted: false, reason, ratio: null, runs, baseNs, patchedNs });
  for (let i = 0; i < runs; i++) {
    for (const [who, prog, list] of [["baseline", base, baseNs], ["patched", patched, patchedNs]] as const) {
      let o: RunOutput;
      try {
        o = await runner.run(prog);
      } catch (e) {
        return fail(`the ${who} build did not run: ${(e as Error).message}`);
      }
      if (o.inputHash !== frozen.input_hash) return fail(`the ${who} build read a different input (hash ${o.inputHash})`);
      if (o.outputHash !== frozen.output_hash) return fail(`the ${who} build's output changed (hash ${o.outputHash}, frozen ${frozen.output_hash})`);
      list.push(o.timeNs);
    }
  }
  const ratio = bootstrapMedianRatio(baseNs, patchedNs, { seed: opts.seed ?? 1, resamples: opts.resamples ?? 10000 });
  const accepted = ratio.lo > threshold;
  const f = (x: number): string => x.toFixed(3);
  return {
    accepted,
    reason: accepted
      ? `faster: ratio ${f(ratio.est)}, 95% interval ${f(ratio.lo)} to ${f(ratio.hi)}, lower bound above ${threshold}`
      : `not clearly faster: ratio ${f(ratio.est)}, 95% interval ${f(ratio.lo)} to ${f(ratio.hi)}, lower bound not above ${threshold}`,
    ratio,
    runs,
    baseNs,
    patchedNs,
  };
}

// ---- Agents ----------------------------------------------------------------------

export interface HistoryItem {
  issue: string;
  outcome: string; // "accepted: ..." or "refused: ..."
}

export interface AgentInput {
  files: ReadonlyMap<string, string>;
  profile?: string; // ntoflame report text of the current version, when the arm has one
  history: HistoryItem[];
}

export interface AgentReply {
  text: string;
  model: string;
  origin: string; // "recorded" | "live"
}

export type Agent = (input: AgentInput, n: number) => Promise<AgentReply>;

const promptPath = fileURLToPath(new URL("../prompts/tune.v1.md", import.meta.url));

export function buildTuneInput(input: AgentInput): string {
  const out: string[] = [];
  for (const [name, text] of input.files) out.push(`=== FILE ${name} ===\n${text}`);
  if (input.profile !== undefined) out.push(`=== PROFILE (ntoflame report of the current version) ===\n${input.profile}`);
  out.push(
    "=== EARLIER PROPOSALS ===\n" +
      (input.history.length === 0 ? "none" : input.history.map((h, i) => `${i + 1}. ${h.issue}: ${h.outcome}`).join("\n")),
  );
  return out.join("\n\n");
}

// Replies recorded earlier, taken in order: reply-1.json, reply-2.json, ...
// Each is {"model": "...", "text": "..."}. The session ends when one is missing.
export function recordedAgent(dir: string): Agent {
  return async (_input, n) => {
    const file = join(dir, `reply-${n}.json`);
    const r = JSON.parse(await readFile(file, "utf8")) as { model?: unknown; text?: unknown };
    if (typeof r.text !== "string" || typeof r.model !== "string") throw new Error(`${file} needs "model" and "text"`);
    return { text: r.text, model: r.model, origin: "recorded" };
  };
}

// The live API, one call per experiment. With saveDir, each reply is written
// as reply-N.json so the session can be replayed with recordedAgent.
export function liveAgent(opts: AiOptions = {}, saveDir?: string): Agent {
  const system = readFileSync(promptPath, "utf8");
  return async (input, n) => {
    const ai = await complete({ prompt: "tune", version: "v1", system, input: buildTuneInput(input) }, { ...opts, mode: "live", saveReply: false });
    if (saveDir !== undefined) {
      await writeFile(join(saveDir, `reply-${n}.json`), JSON.stringify({ promptId: ai.promptId, model: ai.model, text: ai.text }, null, 2) + "\n");
    }
    return { text: ai.text, model: ai.model, origin: "live" };
  };
}

// ---- A session ---------------------------------------------------------------------

export interface Workspace {
  // Writes a full copy of the source folder with these allowlisted files replaced; returns its path.
  materialize(files: ReadonlyMap<string, string>, name: string): Promise<string>;
}

export interface ExperimentLog {
  n: number;
  issue: string;
  why: string;
  model: string;
  origin: string;
  decision: "accepted" | "refused";
  stage: "reply" | "allowlist" | "frozen" | "build" | "gate";
  reason: string;
  ratio: Estimate | null;
  runs: number;
  baseNs: number[]; // raw times: kept out of published logs by the caller
  patchedNs: number[];
}

export interface SessionOptions extends GateOptions {
  experiments?: number; // default 8
  profile?: (program: string) => Promise<string>; // report text of a build, for the profile arm
  onExperiment?: (e: ExperimentLog) => void;
}

export interface SessionResult {
  experiments: ExperimentLog[];
  accepted: number;
  files: Map<string, string>; // the allowlisted files at the end
  frozenHashes: Record<string, string>;
}

export async function session(
  srcDir: string,
  agent: Agent,
  runner: Runner,
  ws: Workspace,
  opts: SessionOptions = {},
): Promise<SessionResult> {
  const frozen = loadFrozen(srcDir);
  // Hashed before the agent has said anything.
  const frozenHashes: Record<string, string> = {};
  for (const f of frozen.frozen) frozenHashes[f] = sha256(readFileSync(join(srcDir, f)));
  let files = new Map<string, string>();
  for (const f of frozen.allow) files.set(f, readFileSync(join(srcDir, f), "utf8"));

  let base = await runner.build(await ws.materialize(files, "base-0"), "base-0");
  const history: HistoryItem[] = [];
  const log: ExperimentLog[] = [];
  const total = opts.experiments ?? 8;
  for (let n = 1; n <= total; n++) {
    const profile = opts.profile !== undefined ? await opts.profile(base) : undefined;
    let reply: AgentReply;
    try {
      reply = await agent({ files, history, ...(profile !== undefined ? { profile } : {}) }, n);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") break; // no more recorded replies
      throw e;
    }
    const entry: ExperimentLog = {
      n, issue: "", why: "", model: reply.model, origin: reply.origin,
      decision: "refused", stage: "reply", reason: "", ratio: null, runs: 0, baseNs: [], patchedNs: [],
    };
    const done = (): void => {
      history.push({ issue: entry.issue || "(unreadable reply)", outcome: `${entry.decision}: ${entry.reason}` });
      log.push(entry);
      opts.onExperiment?.(entry);
    };
    let p: Proposal;
    try {
      p = parseProposal(reply.text);
    } catch (e) {
      entry.reason = (e as Error).message;
      done();
      continue;
    }
    entry.issue = p.issue;
    entry.why = p.why;
    if (p.edits.length === 0 && p.issue === "none") {
      entry.reason = "the agent had nothing more to propose";
      done();
      break;
    }
    const applied = applyProposal(files, p);
    if (!applied.ok) {
      entry.stage = "allowlist";
      entry.reason = applied.reason;
      done();
      continue;
    }
    const dir = await ws.materialize(applied.files, `patch-${n}`);
    const changed = frozen.frozen.find((f) => sha256(readFileSync(join(dir, f))) !== frozenHashes[f]);
    if (changed !== undefined) {
      entry.stage = "frozen";
      entry.reason = `the frozen file ${changed} is not the one hashed at the start`;
      done();
      continue;
    }
    let patched: string;
    try {
      patched = await runner.build(dir, `patch-${n}`);
    } catch (e) {
      entry.stage = "build";
      entry.reason = `it does not build: ${(e as Error).message.split("\n").slice(0, 3).join(" | ")}`;
      done();
      continue;
    }
    const g = await gate(runner, base, patched, frozen, opts);
    entry.stage = "gate";
    entry.reason = g.reason;
    entry.ratio = g.ratio;
    entry.runs = g.runs;
    entry.baseNs = g.baseNs;
    entry.patchedNs = g.patchedNs;
    if (g.accepted) {
      entry.decision = "accepted";
      files = applied.files;
      base = patched;
    }
    done();
  }
  return { experiments: log, accepted: log.filter((e) => e.decision === "accepted").length, files, frozenHashes };
}

// The published form of a session log: everything except the raw times.
export function publicLog(e: ExperimentLog): Omit<ExperimentLog, "baseNs" | "patchedNs"> {
  const { baseNs: _b, patchedNs: _p, ...rest } = e;
  return rest;
}
